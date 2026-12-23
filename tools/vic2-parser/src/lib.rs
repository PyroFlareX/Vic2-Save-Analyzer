//! Browser-side Victoria 2 save parser compiled to WebAssembly.
//!
//! Exports a minimal C ABI used by `site/parser.js`:
//!   vic2_alloc(len) -> ptr
//!   vic2_dealloc(ptr, len)
//!   vic2_parse(ptr, len) -> ptr   (raw save bytes -> UTF-8 JSON)
//!   vic2_result_len() -> len
//!
//! No external crates; no wasm-bindgen. Decodes strict UTF-8, else windows-1252.

use std::alloc::{alloc as raw_alloc, dealloc as raw_dealloc, Layout};
use std::ptr;

static mut RESULT: Vec<u8> = Vec::new();

#[no_mangle]
pub extern "C" fn vic2_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return ptr::null_mut();
    }
    unsafe { raw_alloc(Layout::from_size_align_unchecked(len, 1)) }
}

#[no_mangle]
pub unsafe extern "C" fn vic2_dealloc(ptr: *mut u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        raw_dealloc(ptr, Layout::from_size_align_unchecked(len, 1));
    }
}

#[allow(static_mut_refs)]
#[no_mangle]
pub unsafe extern "C" fn vic2_parse(ptr: *const u8, len: usize) -> *const u8 {
    let bytes: &[u8] = if ptr.is_null() || len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(ptr, len)
    };
    let json = parse_save_bytes(bytes);
    RESULT = json.into_bytes();
    RESULT.as_ptr()
}

#[allow(static_mut_refs)]
#[no_mangle]
pub extern "C" fn vic2_result_len() -> usize {
    unsafe { RESULT.len() }
}

fn utf8_char_len(b: u8) -> usize {
    if b < 0x80 {
        1
    } else if b < 0xE0 {
        2
    } else if b < 0xF0 {
        3
    } else {
        4
    }
}

fn decode_win1252(bytes: &[u8]) -> String {
    const MAP: [u16; 32] = [
        0x20AC, 0x0081, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021,
        0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008D, 0x017D, 0x008F,
        0x0090, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014,
        0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x009D, 0x017E, 0x0178,
    ];
    let mut out = String::with_capacity(bytes.len() + bytes.len() / 8);
    for &b in bytes {
        if b < 0x80 {
            out.push(b as char);
        } else if (0x80..0xA0).contains(&b) {
            out.push(char::from_u32(MAP[(b - 0x80) as usize] as u32).unwrap_or('\u{FFFD}'));
        } else {
            out.push(b as char);
        }
    }
    out
}

fn decode_save(bytes: &[u8]) -> String {
    let bytes = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        &bytes[3..]
    } else {
        bytes
    };
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => decode_win1252(bytes),
    }
}

#[derive(Debug)]
struct Entry {
    key: Option<String>,
    val: Value,
}

#[derive(Debug)]
enum Value {
    Str(String),
    Obj(Vec<Entry>),
}

impl Value {
    fn as_str(&self) -> Option<&str> {
        match self {
            Value::Str(s) => Some(s.as_str()),
            Value::Obj(_) => None,
        }
    }
    fn as_obj(&self) -> Option<&[Entry]> {
        match self {
            Value::Obj(e) => Some(e.as_slice()),
            Value::Str(_) => None,
        }
    }
}

fn first<'a>(obj: &'a [Entry], key: &str) -> Option<&'a Value> {
    obj.iter().find(|e| e.key.as_deref() == Some(key)).map(|e| &e.val)
}

fn get_str<'a>(obj: &'a [Entry], key: &str) -> &'a str {
    first(obj, key).and_then(Value::as_str).unwrap_or("")
}

struct Parser<'a> {
    src: &'a str,
    b: &'a [u8],
    i: usize,
}

impl<'a> Parser<'a> {
    fn new(src: &'a str) -> Self {
        Self {
            src,
            b: src.as_bytes(),
            i: 0,
        }
    }

    fn skip_ws(&mut self) {
        let n = self.b.len();
        while self.i < n {
            match self.b[self.i] {
                b' ' | b'\t' | b'\r' | b'\n' => self.i += 1,
                b'#' => {
                    while self.i < n && self.b[self.i] != b'\n' {
                        self.i += 1;
                    }
                }
                _ => break,
            }
        }
    }

    fn read_bare(&mut self) -> String {
        let start = self.i;
        let n = self.b.len();
        while self.i < n {
            let c = self.b[self.i];
            if c == b' ' || c == b'\t' || c == b'\r' || c == b'\n' || c == b'{' || c == b'}' || c == b'=' || c == b'#' || c == b'"' {
                break;
            }
            self.i += 1;
        }
        self.src[start..self.i].to_string()
    }

    fn read_quoted(&mut self) -> String {
        let n = self.b.len();
        self.i += 1; // opening quote
        let mut out = String::new();
        while self.i < n {
            let c = self.b[self.i];
            if c == b'\\' && self.i + 1 < n {
                let next = self.b[self.i + 1];
                match next {
                    b'"' => {
                        out.push('"');
                        self.i += 2;
                    }
                    b'\\' => {
                        out.push('\\');
                        self.i += 2;
                    }
                    _ => {
                        out.push('\\');
                        self.i += 1;
                    }
                }
                continue;
            }
            if c == b'"' {
                self.i += 1;
                break;
            }
            let clen = utf8_char_len(c);
            let end = (self.i + clen).min(n);
            out.push_str(&self.src[self.i..end]);
            self.i = end;
        }
        out
    }

    fn parse_obj(&mut self, braced: bool) -> Value {
        let mut entries: Vec<Entry> = Vec::new();
        let n = self.b.len();
        loop {
            self.skip_ws();
            if self.i >= n {
                break;
            }
            if braced && self.b[self.i] == b'}' {
                self.i += 1;
                break;
            }
            if self.b[self.i] == b'{' {
                self.i += 1;
                let val = self.parse_obj(true);
                entries.push(Entry { key: None, val });
                continue;
            }
            let key = if self.b[self.i] == b'"' {
                self.read_quoted()
            } else {
                self.read_bare()
            };
            if key.is_empty() {
                self.i += 1;
                continue;
            }
            self.skip_ws();
            if self.i < n && self.b[self.i] == b'=' {
                self.i += 1;
                self.skip_ws();
                let val = if self.i < n && self.b[self.i] == b'{' {
                    self.i += 1;
                    self.parse_obj(true)
                } else if self.i < n && self.b[self.i] == b'"' {
                    Value::Str(self.read_quoted())
                } else {
                    Value::Str(self.read_bare())
                };
                entries.push(Entry {
                    key: Some(key),
                    val,
                });
            } else {
                entries.push(Entry {
                    key: None,
                    val: Value::Str(key),
                });
            }
        }
        Value::Obj(entries)
    }
}

fn parse_entries(src: &str) -> Vec<Entry> {
    let mut p = Parser::new(src);
    match p.parse_obj(false) {
        Value::Obj(e) => e,
        Value::Str(_) => Vec::new(),
    }
}

fn find_war_blocks(text: &str) -> Vec<(&'static str, &str)> {
    let b = text.as_bytes();
    let n = b.len();
    let mut blocks: Vec<(&'static str, &str)> = Vec::new();
    let mut p = 0usize;

    while p < n {
        let line_start = p == 0 || b[p - 1] == b'\n' || b[p - 1] == b'\r';
        if !line_start {
            p += 1;
            continue;
        }
        let mut j = p;
        while j < n && (b[j] == b' ' || b[j] == b'\t') {
            j += 1;
        }
        let (kind, word_len) = if text[j..].starts_with("active_war") {
            ("active", "active_war".len())
        } else if text[j..].starts_with("previous_war") {
            ("previous", "previous_war".len())
        } else {
            p += 1;
            continue;
        };
        let mut e = j + word_len;
        while e < n && (b[e] == b' ' || b[e] == b'\t') {
            e += 1;
        }
        if e >= n || b[e] != b'=' {
            p += 1;
            continue;
        }
        e += 1;
        while e < n && matches!(b[e], b' ' | b'\t' | b'\r' | b'\n') {
            e += 1;
        }
        if e >= n || b[e] != b'{' {
            p += 1;
            continue;
        }
        let open = e;
        let mut depth = 1i32;
        let mut q = open + 1;
        let mut in_string = false;
        let mut close: Option<usize> = None;
        while q < n {
            let c = b[q];
            if in_string {
                if c == b'\\' {
                    q += 1;
                    if q < n {
                        q += utf8_char_len(b[q]);
                    }
                    continue;
                }
                if c == b'"' {
                    in_string = false;
                }
                q += 1;
                continue;
            }
            match c {
                b'"' => in_string = true,
                b'{' => depth += 1,
                b'}' => {
                    depth -= 1;
                    if depth == 0 {
                        close = Some(q);
                        break;
                    }
                }
                _ => {}
            }
            q += 1;
        }
        if let Some(close) = close {
            blocks.push((kind, &text[open + 1..close]));
            p = close + 1;
        } else {
            break;
        }
    }
    blocks
}

fn parse_num(s: &str) -> Option<f64> {
    let t = s.trim();
    if t.is_empty() {
        return None;
    }
    let n: f64 = t.parse().ok()?;
    if n.is_finite() {
        Some(n)
    } else {
        None
    }
}

fn parse_side(obj: Option<&Value>) -> String {
    let mut country = String::new();
    let mut leader = String::new();
    let mut losses: f64 = 0.0;
    let mut units: Vec<(String, f64)> = Vec::new();

    if let Some(Value::Obj(entries)) = obj {
        for e in entries {
            let k = match &e.key {
                Some(k) => k.as_str(),
                None => continue,
            };
            let v = match &e.val {
                Value::Str(s) => s.as_str(),
                Value::Obj(_) => continue,
            };
            match k {
                "country" => country = v.to_string(),
                "leader" => leader = v.to_string(),
                "losses" => losses = parse_num(v).unwrap_or(0.0),
                _ => {
                    if let Some(size) = parse_num(v) {
                        units.push((k.to_string(), size));
                    }
                }
            }
        }
    }

    let mut out = String::new();
    out.push_str("{\"country\":");
    json_str(&mut out, &country);
    out.push_str(",\"leader\":");
    json_str(&mut out, &leader);
    out.push_str(",\"losses\":");
    write_num(&mut out, losses);
    out.push_str(",\"units\":[");
    for (i, (name, size)) in units.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push('[');
        json_str(&mut out, name);
        out.push(',');
        write_num(&mut out, *size);
        out.push(']');
    }
    out.push_str("]}");
    out
}

fn parse_battle(obj: &[Entry]) -> String {
    let name = get_str(obj, "name");
    let location = get_str(obj, "location");
    let result = get_str(obj, "result");
    let attacker_won = result.starts_with('y') || result.starts_with('Y');

    let mut out = String::new();
    out.push_str("{\"name\":");
    json_str(&mut out, name);
    out.push_str(",\"location\":");
    json_str(&mut out, location);
    out.push_str(",\"attackerWon\":");
    out.push_str(if attacker_won { "true" } else { "false" });
    out.push_str(",\"attacker\":");
    out.push_str(&parse_side(first(obj, "attacker")));
    out.push_str(",\"defender\":");
    out.push_str(&parse_side(first(obj, "defender")));
    out.push('}');
    out
}

fn collect_battles(entries: &[Entry], out: &mut Vec<String>) {
    for e in entries {
        if e.key.is_none() {
            continue;
        }
        if e.key.as_deref() == Some("battle") {
            if let Value::Obj(obj) = &e.val {
                out.push(parse_battle(obj));
                continue;
            }
        }
        if let Value::Obj(obj) = &e.val {
            collect_battles(obj, out);
        }
    }
}

fn date_key_parts(s: &str) -> Option<(u64, u64, u64)> {
    let mut it = s.split('.');
    let y = it.next()?;
    let m = it.next()?;
    let d = it.next()?;
    if it.next().is_some() {
        return None;
    }
    if y.is_empty() || m.is_empty() || d.is_empty() {
        return None;
    }
    if !y.bytes().all(|b| b.is_ascii_digit())
        || !m.bytes().all(|b| b.is_ascii_digit())
        || !d.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    Some((y.parse().ok()?, m.parse().ok()?, d.parse().ok()?))
}

fn obj_has_add_participant(obj: &[Entry]) -> bool {
    obj.iter().any(|e| {
        matches!(e.key.as_deref(), Some("add_attacker") | Some("add_defender"))
            && matches!(e.val, Value::Str(_))
    })
}

fn find_first_date(history: Option<&Value>) -> String {
    let mut best: Option<(u64, u64, u64, String)> = None;
    if let Some(Value::Obj(entries)) = history {
        for e in entries {
            let key = match &e.key {
                Some(k) => k.as_str(),
                None => continue,
            };
            let parts = match date_key_parts(key) {
                Some(p) => p,
                None => continue,
            };
            let obj = match &e.val {
                Value::Obj(o) if obj_has_add_participant(o) => o,
                _ => continue,
            };
            let _ = obj;
            let better = match &best {
                None => true,
                Some((y, m, d, _)) => parts < (*y, *m, *d),
            };
            if better {
                best = Some((parts.0, parts.1, parts.2, key.to_string()));
            }
        }
    }
    best.map(|(_, _, _, s)| s).unwrap_or_default()
}

fn add_unique(arr: &mut Vec<String>, v: &str) {
    if v.is_empty() || v == "---" {
        return;
    }
    if !arr.iter().any(|x| x == v) {
        arr.push(v.to_string());
    }
}

fn parse_war(kind: &str, content: &str) -> String {
    let root = parse_entries(content);
    let name = get_str(&root, "name");
    let start = get_str(&root, "action");

    let mut wargoal = String::new();
    if let Some(Value::Obj(orig)) = first(&root, "original_wargoal") {
        wargoal = get_str(orig, "casus_belli").to_string();
    }
    if wargoal.is_empty() {
        if let Some(Value::Obj(goal)) = first(&root, "war_goal") {
            wargoal = get_str(goal, "casus_belli").to_string();
        }
    }

    let mut attackers: Vec<String> = Vec::new();
    let mut defenders: Vec<String> = Vec::new();
    add_unique(&mut attackers, get_str(&root, "original_attacker"));
    add_unique(&mut defenders, get_str(&root, "original_defender"));

    for e in &root {
        match e.key.as_deref() {
            Some("attacker") => {
                if let Value::Str(s) = &e.val {
                    add_unique(&mut attackers, s);
                }
            }
            Some("defender") => {
                if let Value::Str(s) = &e.val {
                    add_unique(&mut defenders, s);
                }
            }
            _ => {}
        }
    }

    let history = first(&root, "history");
    if let Some(Value::Obj(entries)) = history {
        for e in entries {
            if e.key.is_none() {
                continue;
            }
            if let Value::Obj(ev) = &e.val {
                for ev_e in ev {
                    match ev_e.key.as_deref() {
                        Some("add_attacker") => {
                            if let Value::Str(s) = &ev_e.val {
                                add_unique(&mut attackers, s);
                            }
                        }
                        Some("add_defender") => {
                            if let Value::Str(s) = &ev_e.val {
                                add_unique(&mut defenders, s);
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    let mut battles: Vec<String> = Vec::new();
    collect_battles(&root, &mut battles);

    let first_date = find_first_date(history);

    let mut out = String::new();
    out.push_str("{\"kind\":");
    json_str(&mut out, kind);
    out.push_str(",\"name\":");
    json_str(&mut out, name);
    out.push_str(",\"start\":");
    json_str(&mut out, start);
    out.push_str(",\"firstDate\":");
    json_str(&mut out, &first_date);
    out.push_str(",\"wargoal\":");
    json_str(&mut out, &wargoal);
    out.push_str(",\"attackers\":");
    json_str_array(&mut out, &attackers);
    out.push_str(",\"defenders\":");
    json_str_array(&mut out, &defenders);
    out.push_str(",\"battles\":[");
    for (i, b) in battles.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(b);
    }
    out.push_str("]}");
    out
}

fn extract_meta(head: &str, key: &str) -> Option<String> {
    for line in head.lines() {
        let line = line.trim_start_matches('\u{feff}').trim_start();
        let rest = match line.strip_prefix(key) {
            Some(r) => r,
            None => continue,
        };
        let rest = rest.trim_start();
        let rest = match rest.strip_prefix('=') {
            Some(r) => r,
            None => continue,
        };
        let v = rest.trim_start();
        if let Some(v) = v.strip_prefix('"') {
            let mut out = String::new();
            let mut chars = v.chars();
            while let Some(c) = chars.next() {
                if c == '\\' {
                    if let Some(n) = chars.next() {
                        out.push(n);
                    }
                    continue;
                }
                if c == '"' {
                    break;
                }
                out.push(c);
            }
            return Some(out);
        }
        return Some(v.split_whitespace().next().unwrap_or("").to_string());
    }
    None
}

fn json_str(out: &mut String, s: &str) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn json_str_array(out: &mut String, arr: &[String]) {
    out.push('[');
    for (i, s) in arr.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        json_str(out, s);
    }
    out.push(']');
}

fn write_num(out: &mut String, n: f64) {
    if n.is_finite() && n.fract() == 0.0 && n.abs() < 9.0e15 {
        out.push_str(&format!("{}", n as i64));
    } else if n.is_finite() {
        out.push_str(&format!("{}", n));
    } else {
        out.push('0');
    }
}

// ---------- Economy extraction ----------

fn eco_is_ws(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\r' | b'\n')
}

fn eco_skip_ws_comments(b: &[u8], i: &mut usize) {
    let n = b.len();
    while *i < n {
        match b[*i] {
            b' ' | b'\t' | b'\r' | b'\n' => *i += 1,
            b'#' => {
                while *i < n && b[*i] != b'\n' {
                    *i += 1;
                }
            }
            _ => break,
        }
    }
}

fn eco_scan_block_end(b: &[u8], open: usize) -> Option<usize> {
    let n = b.len();
    if open >= n || b[open] != b'{' {
        return None;
    }
    let mut depth: i32 = 1;
    let mut i = open + 1;
    while i < n {
        match b[i] {
            b'"' => {
                i += 1;
                while i < n {
                    if b[i] == b'\\' {
                        i += 2;
                        continue;
                    }
                    if b[i] == b'"' {
                        i += 1;
                        break;
                    }
                    i += 1;
                }
            }
            b'#' => {
                while i < n && b[i] != b'\n' {
                    i += 1;
                }
            }
            b'{' => {
                depth += 1;
                i += 1;
            }
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i);
                }
                i += 1;
            }
            _ => i += 1,
        }
    }
    None
}

fn eco_skip_quoted(b: &[u8], mut i: usize) -> usize {
    let n = b.len();
    if i >= n || b[i] != b'"' {
        return i;
    }
    i += 1;
    while i < n {
        if b[i] == b'\\' {
            i += 2;
            continue;
        }
        if b[i] == b'"' {
            return i + 1;
        }
        i += 1;
    }
    n
}

fn eco_read_quoted(text: &str, b: &[u8], i: &mut usize) -> String {
    let n = b.len();
    let mut out = String::new();
    if *i < n && b[*i] == b'"' {
        *i += 1;
    }
    while *i < n {
        let c = b[*i];
        if c == b'\\' && *i + 1 < n {
            let next = b[*i + 1];
            match next {
                b'"' => {
                    out.push('"');
                    *i += 2;
                }
                b'\\' => {
                    out.push('\\');
                    *i += 2;
                }
                _ => {
                    out.push('\\');
                    *i += 1;
                }
            }
            continue;
        }
        if c == b'"' {
            *i += 1;
            break;
        }
        let clen = utf8_char_len(c);
        let end = (*i + clen).min(n);
        out.push_str(&text[*i..end]);
        *i = end;
    }
    out
}

fn eco_read_key(text: &str, b: &[u8], i: &mut usize) -> Option<String> {
    let n = b.len();
    if *i >= n {
        return None;
    }
    if b[*i] == b'"' {
        return Some(eco_read_quoted(text, b, i));
    }
    let start = *i;
    while *i < n {
        let c = b[*i];
        if eco_is_ws(c) || c == b'{' || c == b'}' || c == b'=' || c == b'#' || c == b'"' {
            break;
        }
        *i += 1;
    }
    if *i == start {
        None
    } else {
        Some(text[start..*i].to_string())
    }
}

fn eco_province_owner_matches(content: &str, player: &str) -> bool {
    let b = content.as_bytes();
    let n = b.len();
    let mut i = 0usize;
    while i < n {
        eco_skip_ws_comments(b, &mut i);
        if i >= n {
            break;
        }
        if b[i] == b'{' {
            match eco_scan_block_end(b, i) {
                Some(close) => {
                    i = close + 1;
                    continue;
                }
                None => break,
            }
        }
        let key = match eco_read_key(content, b, &mut i) {
            Some(k) => k,
            None => {
                i += 1;
                continue;
            }
        };
        eco_skip_ws_comments(b, &mut i);
        if i < n && b[i] == b'=' {
            i += 1;
            eco_skip_ws_comments(b, &mut i);
            if i >= n {
                break;
            }
            if b[i] == b'{' {
                match eco_scan_block_end(b, i) {
                    Some(close) => {
                        i = close + 1;
                    }
                    None => break,
                }
            } else if b[i] == b'"' {
                let val = eco_read_quoted(content, b, &mut i);
                if key == "owner" {
                    return val == player;
                }
            } else {
                let start = i;
                while i < n {
                    let c = b[i];
                    if eco_is_ws(c) || c == b'}' || c == b'#' {
                        break;
                    }
                    i += 1;
                }
                if key == "owner" {
                    return &content[start..i] == player;
                }
            }
        }
    }
    false
}

struct EcoTopScan<'a> {
    worldmarket: Option<&'a str>,
    country: Option<&'a str>,
    budget_balance: Option<&'a str>,
    provinces: Vec<(String, &'a str)>,
}

fn eco_scan_top<'a>(text: &'a str, player: &str) -> EcoTopScan<'a> {
    let b = text.as_bytes();
    let n = b.len();
    let mut i = 0usize;
    let mut scan = EcoTopScan {
        worldmarket: None,
        country: None,
        budget_balance: None,
        provinces: Vec::new(),
    };
    while i < n {
        eco_skip_ws_comments(b, &mut i);
        if i >= n {
            break;
        }
        if b[i] == b'{' || b[i] == b'}' {
            i += 1;
            continue;
        }
        let key = match eco_read_key(text, b, &mut i) {
            Some(k) => k,
            None => {
                i += 1;
                continue;
            }
        };
        eco_skip_ws_comments(b, &mut i);
        if i >= n {
            break;
        }
        if b[i] == b'=' {
            i += 1;
            eco_skip_ws_comments(b, &mut i);
            if i >= n {
                break;
            }
            if b[i] == b'{' {
                let open = i;
                let close = match eco_scan_block_end(b, open) {
                    Some(c) => c,
                    None => break,
                };
                let content = &text[open + 1..close];
                if key == "worldmarket" {
                    if scan.worldmarket.is_none() {
                        scan.worldmarket = Some(content);
                    }
                } else if key == "budget_balance" {
                    if scan.budget_balance.is_none() {
                        scan.budget_balance = Some(content);
                    }
                } else if !player.is_empty() && key == player {
                    if scan.country.is_none() {
                        scan.country = Some(content);
                    }
                } else if !player.is_empty()
                    && !key.is_empty()
                    && key.bytes().all(|c| c.is_ascii_digit())
                {
                    if eco_province_owner_matches(content, player) {
                        scan.provinces.push((key, content));
                    }
                }
                i = close + 1;
            } else if b[i] == b'"' {
                i = eco_skip_quoted(b, i);
            } else {
                while i < n {
                    let c = b[i];
                    if eco_is_ws(c) || c == b'}' || c == b'#' {
                        break;
                    }
                    i += 1;
                }
            }
        }
    }
    scan
}

fn eco_find_num(obj: &[Entry], key: &str) -> Option<f64> {
    for e in obj {
        if e.key.as_deref() == Some(key) {
            if let Value::Str(s) = &e.val {
                if let Some(n) = parse_num(s) {
                    return Some(n);
                }
            }
        }
    }
    None
}

fn eco_find_str_opt<'a>(obj: &'a [Entry], key: &str) -> Option<&'a str> {
    for e in obj {
        if e.key.as_deref() == Some(key) {
            if let Value::Str(s) = &e.val {
                return Some(s.as_str());
            }
        }
    }
    None
}

fn eco_find_bool(obj: &[Entry], key: &str) -> bool {
    for e in obj {
        if e.key.as_deref() == Some(key) {
            if let Value::Str(s) = &e.val {
                let t = s.trim();
                return t.starts_with('y') || t.starts_with('Y');
            }
        }
    }
    false
}

fn eco_map_num(m: Option<&[Entry]>, key: &str) -> Option<f64> {
    m.and_then(|o| eco_find_num(o, key))
}

fn eco_collect_numbers(entries: &[Entry]) -> Vec<f64> {
    let mut out = Vec::new();
    for e in entries {
        if let Value::Str(s) = &e.val {
            if let Some(n) = parse_num(s) {
                out.push(n);
            }
        }
    }
    out
}

fn eco_parse_f64_block(content: Option<&str>) -> Vec<f64> {
    match content {
        Some(c) => {
            let root = parse_entries(c);
            eco_collect_numbers(&root)
        }
        None => Vec::new(),
    }
}

struct EcoMarketPrice {
    good: String,
    price: f64,
    previous: f64,
    change: f64,
    supply: f64,
    world_pool: f64,
    demand: f64,
    sold: f64,
    world_sold: f64,
    player_balance: f64,
    history: Vec<f64>,
}

struct EcoMarket {
    last_update: String,
    history_points: usize,
    prices: Vec<EcoMarketPrice>,
}

fn eco_parse_market(content: &str) -> Option<EcoMarket> {
    let root = parse_entries(content);
    let price_pool = match first(&root, "price_pool").and_then(Value::as_obj) {
        Some(o) => o,
        None => return None,
    };
    let mut raw_prices: Vec<(String, f64)> = Vec::new();
    for e in price_pool {
        if let Some(k) = &e.key {
            if let Value::Str(s) = &e.val {
                if let Some(n) = parse_num(s) {
                    raw_prices.push((k.clone(), n));
                }
            }
        }
    }
    if raw_prices.is_empty() {
        return None;
    }
    raw_prices.sort_by(|a, b| a.0.cmp(&b.0));

    let last_map = first(&root, "last_price_history").and_then(Value::as_obj);
    let change_map = first(&root, "price_change").and_then(Value::as_obj);
    let supply_map = first(&root, "supply_pool").and_then(Value::as_obj);
    let world_map = first(&root, "worldmarket_pool").and_then(Value::as_obj);
    let demand_map = first(&root, "demand").and_then(Value::as_obj);
    let sold_map = first(&root, "actual_sold").and_then(Value::as_obj);
    let world_sold_map = first(&root, "actual_sold_world").and_then(Value::as_obj);
    let balance_map = first(&root, "player_balance").and_then(Value::as_obj);

    let mut snapshots: Vec<&[Entry]> = Vec::new();
    for e in &root {
        if e.key.as_deref() == Some("price_history") {
            if let Value::Obj(o) = &e.val {
                snapshots.push(o.as_slice());
            }
        }
    }
    let history_points = snapshots.len();

    let mut prices = Vec::with_capacity(raw_prices.len());
    for (good, price) in raw_prices {
        let previous = eco_map_num(last_map, &good).unwrap_or(price);
        let change = eco_map_num(change_map, &good).unwrap_or(price - previous);
        let supply = eco_map_num(supply_map, &good).unwrap_or(0.0);
        let world_pool = eco_map_num(world_map, &good).unwrap_or(0.0);
        let demand = eco_map_num(demand_map, &good).unwrap_or(0.0);
        let sold = eco_map_num(sold_map, &good).unwrap_or(0.0);
        let world_sold = eco_map_num(world_sold_map, &good).unwrap_or(0.0);
        let player_balance = eco_map_num(balance_map, &good).unwrap_or(0.0);
        let mut history = Vec::with_capacity(snapshots.len());
        for snap in &snapshots {
            if let Some(v) = eco_find_num(snap, &good) {
                history.push(v);
            }
        }
        prices.push(EcoMarketPrice {
            good,
            price,
            previous,
            change,
            supply,
            world_pool,
            demand,
            sold,
            world_sold,
            player_balance,
            history,
        });
    }

    Some(EcoMarket {
        last_update: get_str(&root, "price_history_last_update").to_string(),
        history_points,
        prices,
    })
}

struct EcoTradeItem {
    good: String,
    limit: f64,
    buy: bool,
    automate: bool,
}

struct EcoFactoryAgg {
    building: String,
    count: f64,
    levels: f64,
    income: f64,
    spending: f64,
    money: f64,
    workers: f64,
}

struct EcoFactories {
    count: f64,
    levels: f64,
    total_income: f64,
    total_spending: f64,
    total_money: f64,
    total_workers: f64,
    by_type: Vec<EcoFactoryAgg>,
}

fn eco_empty_factories() -> EcoFactories {
    EcoFactories {
        count: 0.0,
        levels: 0.0,
        total_income: 0.0,
        total_spending: 0.0,
        total_money: 0.0,
        total_workers: 0.0,
        by_type: Vec::new(),
    }
}

struct EcoCountry {
    tag: String,
    money: f64,
    bank_money: f64,
    bank_lent: f64,
    tax_base: f64,
    poor_tax: f64,
    middle_tax: f64,
    rich_tax: f64,
    tariffs: f64,
    max_tariff: f64,
    incomes: Vec<f64>,
    expenses: Vec<f64>,
    income_total: f64,
    expense_total: f64,
    balance: f64,
    budget_history: Vec<f64>,
    stockpile: Vec<(String, f64)>,
    trade: Vec<EcoTradeItem>,
    national_focus: Vec<(String, f64)>,
    state_count: f64,
    state_savings: f64,
    state_interest: f64,
    factories: EcoFactories,
}

fn eco_employment_workers(obj: &[Entry]) -> f64 {
    let mut total = 0.0;
    let emp = match first(obj, "employment").and_then(Value::as_obj) {
        Some(e) => e,
        None => return 0.0,
    };
    let employees = match first(emp, "employees").and_then(Value::as_obj) {
        Some(e) => e,
        None => return 0.0,
    };
    for e in employees {
        if e.key.is_none() {
            if let Value::Obj(sub) = &e.val {
                if let Some(n) = eco_find_num(sub, "count") {
                    total += n;
                }
            }
        }
    }
    total
}

fn eco_collect_focus_strings(val: &Value, out: &mut Vec<String>) {
    match val {
        Value::Str(s) => {
            if !s.is_empty() {
                out.push(s.clone());
            }
        }
        Value::Obj(entries) => {
            if let Some(s) = first(entries, "focus").and_then(Value::as_str) {
                if !s.is_empty() {
                    out.push(s.to_string());
                }
                return;
            }
            if let Some(s) = first(entries, "name").and_then(Value::as_str) {
                if !s.is_empty() {
                    out.push(s.to_string());
                }
                return;
            }
            let mut found = false;
            for e in entries {
                if let Value::Str(s) = &e.val {
                    if !s.is_empty() {
                        out.push(s.clone());
                        found = true;
                    }
                }
            }
            if !found {
                for e in entries {
                    eco_collect_focus_strings(&e.val, out);
                }
            }
        }
    }
}

fn eco_parse_country(content: &str, tag: &str, budget_history: Vec<f64>) -> EcoCountry {
    let root = parse_entries(content);
    let money = eco_find_num(&root, "money").unwrap_or(0.0);
    let bank = first(&root, "bank").and_then(Value::as_obj);
    let bank_money = eco_map_num(bank, "money").unwrap_or(0.0);
    let bank_lent = eco_map_num(bank, "money_lent").unwrap_or(0.0);
    let tax_base = eco_find_num(&root, "tax_base").unwrap_or(0.0);
    let poor_tax = first(&root, "poor_tax")
        .and_then(Value::as_obj)
        .and_then(|o| eco_find_num(o, "current"))
        .unwrap_or(0.0);
    let middle_tax = first(&root, "middle_tax")
        .and_then(Value::as_obj)
        .and_then(|o| eco_find_num(o, "current"))
        .unwrap_or(0.0);
    let rich_tax = first(&root, "rich_tax")
        .and_then(Value::as_obj)
        .and_then(|o| eco_find_num(o, "current"))
        .unwrap_or(0.0);
    let tariffs = eco_find_num(&root, "tariffs").unwrap_or(0.0);
    let max_tariff = eco_find_num(&root, "max_tariff").unwrap_or(0.0);

    let incomes = first(&root, "incomes")
        .and_then(Value::as_obj)
        .map(eco_collect_numbers)
        .unwrap_or_default();
    let expenses = first(&root, "expenses")
        .and_then(Value::as_obj)
        .map(eco_collect_numbers)
        .unwrap_or_default();
    let income_total: f64 = incomes.iter().sum();
    let expense_total: f64 = expenses.iter().sum();
    let balance = income_total - expense_total;

    let mut stockpile: Vec<(String, f64)> = Vec::new();
    if let Some(obj) = first(&root, "stockpile").and_then(Value::as_obj) {
        for e in obj {
            if let Some(k) = &e.key {
                if let Value::Str(s) = &e.val {
                    if let Some(n) = parse_num(s) {
                        stockpile.push((k.clone(), n));
                    }
                }
            }
        }
    }
    stockpile.sort_by(|a, b| a.0.cmp(&b.0));

    let mut trade: Vec<EcoTradeItem> = Vec::new();
    if let Some(obj) = first(&root, "trade").and_then(Value::as_obj) {
        for e in obj {
            if let Some(good) = &e.key {
                if let Value::Obj(item) = &e.val {
                    let limit = eco_find_num(item, "limit").unwrap_or(0.0);
                    if limit.abs() > 0.0 {
                        trade.push(EcoTradeItem {
                            good: good.clone(),
                            limit,
                            buy: eco_find_bool(item, "buy"),
                            automate: eco_find_bool(item, "automate_trade"),
                        });
                    }
                }
            }
        }
    }
    trade.sort_by(|a, b| a.good.cmp(&b.good));

    let mut national_focus: Vec<(String, f64)> = Vec::new();
    for e in &root {
        if e.key.as_deref() == Some("national_focus") {
            let mut vals: Vec<String> = Vec::new();
            eco_collect_focus_strings(&e.val, &mut vals);
            for v in vals {
                if let Some(slot) = national_focus.iter_mut().find(|(n, _)| *n == v) {
                    slot.1 += 1.0;
                } else {
                    national_focus.push((v, 1.0));
                }
            }
        }
    }
    national_focus.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(&b.0))
    });

    let mut factories = eco_empty_factories();
    let mut state_count = 0.0;
    let mut state_savings = 0.0;
    let mut state_interest = 0.0;
    for e in &root {
        if e.key.as_deref() != Some("state") {
            continue;
        }
        let state = match &e.val {
            Value::Obj(o) => o.as_slice(),
            _ => continue,
        };
        state_count += 1.0;
        state_savings += eco_find_num(state, "savings").unwrap_or(0.0);
        state_interest += eco_find_num(state, "interest").unwrap_or(0.0);
        for se in state {
            if se.key.as_deref() != Some("state_buildings") {
                continue;
            }
            let sb = match &se.val {
                Value::Obj(o) => o.as_slice(),
                _ => continue,
            };
            let mut building_objs: Vec<&[Entry]> = Vec::new();
            if eco_find_str_opt(sb, "building").is_some() {
                building_objs.push(sb);
            } else {
                for be in sb {
                    if let Value::Obj(sub) = &be.val {
                        if eco_find_str_opt(sub, "building").is_some() {
                            building_objs.push(sub.as_slice());
                        }
                    }
                }
            }
            for b in building_objs {
                let building = eco_find_str_opt(b, "building").unwrap_or("").to_string();
                if building.is_empty() {
                    continue;
                }
                let level = eco_find_num(b, "level").unwrap_or(0.0);
                let income = eco_find_num(b, "last_income").unwrap_or(0.0);
                let spending = eco_find_num(b, "last_spending").unwrap_or(0.0);
                let bmoney = eco_find_num(b, "money").unwrap_or(0.0);
                let workers = eco_employment_workers(b);
                factories.count += 1.0;
                factories.levels += level;
                factories.total_income += income;
                factories.total_spending += spending;
                factories.total_money += bmoney;
                factories.total_workers += workers;
                if let Some(agg) = factories.by_type.iter_mut().find(|a| a.building == building) {
                    agg.count += 1.0;
                    agg.levels += level;
                    agg.income += income;
                    agg.spending += spending;
                    agg.money += bmoney;
                    agg.workers += workers;
                } else {
                    factories.by_type.push(EcoFactoryAgg {
                        building,
                        count: 1.0,
                        levels: level,
                        income,
                        spending,
                        money: bmoney,
                        workers,
                    });
                }
            }
        }
    }
    factories.by_type.sort_by(|a, b| {
        b.income
            .partial_cmp(&a.income)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.building.cmp(&b.building))
    });

    EcoCountry {
        tag: tag.to_string(),
        money,
        bank_money,
        bank_lent,
        tax_base,
        poor_tax,
        middle_tax,
        rich_tax,
        tariffs,
        max_tariff,
        incomes,
        expenses,
        income_total,
        expense_total,
        balance,
        budget_history,
        stockpile,
        trade,
        national_focus,
        state_count,
        state_savings,
        state_interest,
        factories,
    }
}

struct EcoPopType {
    ty: String,
    population: f64,
    pops: f64,
    literacy_weighted: f64,
    money: f64,
    everyday_weighted: f64,
    luxury_weighted: f64,
}

struct EcoProvince {
    id: f64,
    name: String,
    population: f64,
    literacy: f64,
    rgo_good: String,
    rgo_income: f64,
    rgo_workers: f64,
    rgo_present: bool,
}

struct EcoPops {
    total: f64,
    literacy: f64,
    money: f64,
    everyday: f64,
    luxury: f64,
    types: Vec<EcoPopType>,
    provinces: Vec<EcoProvince>,
    artisans_pops: f64,
    artisans_population: f64,
    artisans_production_income: f64,
    artisans_needs_cost: f64,
}

fn eco_parse_pops<'a>(provinces: &[(String, &'a str)]) -> EcoPops {
    let mut total_pop = 0.0;
    let mut total_lit_w = 0.0;
    let mut total_money = 0.0;
    let mut total_everyday_w = 0.0;
    let mut total_luxury_w = 0.0;
    let mut types: Vec<EcoPopType> = Vec::new();
    let mut prov_out: Vec<EcoProvince> = Vec::new();
    let mut artisans_pops = 0.0;
    let mut artisans_population = 0.0;
    let mut artisans_production_income = 0.0;
    let mut artisans_needs_cost = 0.0;

    for (id_key, content) in provinces {
        let root = parse_entries(*content);
        let id = parse_num(id_key.as_str()).unwrap_or(0.0);
        let name = get_str(&root, "name").to_string();

        let mut rgo_good = String::new();
        let mut rgo_income = 0.0;
        let mut rgo_workers = 0.0;
        let mut rgo_present = false;
        if let Some(rgo) = first(&root, "rgo").and_then(Value::as_obj) {
            rgo_present = true;
            rgo_good = get_str(rgo, "goods_type").to_string();
            rgo_income = eco_find_num(rgo, "last_income").unwrap_or(0.0);
            rgo_workers = eco_employment_workers(rgo);
        }

        let mut prov_pop = 0.0;
        let mut prov_lit_w = 0.0;

        for e in &root {
            let pop_type = match &e.key {
                Some(k) => k.as_str(),
                None => continue,
            };
            let pop_obj = match &e.val {
                Value::Obj(o) => o.as_slice(),
                _ => continue,
            };
            let size = match eco_find_num(pop_obj, "size") {
                Some(v) => v,
                None => continue,
            };
            let money = eco_find_num(pop_obj, "money").unwrap_or(0.0);
            let literacy = eco_find_num(pop_obj, "literacy").unwrap_or(0.0);
            let everyday = eco_find_num(pop_obj, "everyday_needs").unwrap_or(0.0);
            let luxury = eco_find_num(pop_obj, "luxury_needs").unwrap_or(0.0);

            let lit_w = literacy * size;
            let everyday_w = everyday * size;
            let luxury_w = luxury * size;

            prov_pop += size;
            prov_lit_w += lit_w;
            total_pop += size;
            total_lit_w += lit_w;
            total_money += money;
            total_everyday_w += everyday_w;
            total_luxury_w += luxury_w;

            if let Some(t) = types.iter_mut().find(|t| t.ty == pop_type) {
                t.population += size;
                t.pops += 1.0;
                t.literacy_weighted += lit_w;
                t.money += money;
                t.everyday_weighted += everyday_w;
                t.luxury_weighted += luxury_w;
            } else {
                types.push(EcoPopType {
                    ty: pop_type.to_string(),
                    population: size,
                    pops: 1.0,
                    literacy_weighted: lit_w,
                    money,
                    everyday_weighted: everyday_w,
                    luxury_weighted: luxury_w,
                });
            }

            if pop_type == "artisans" {
                artisans_pops += 1.0;
                artisans_population += size;
                artisans_production_income +=
                    eco_find_num(pop_obj, "production_income").unwrap_or(0.0);
                artisans_needs_cost += eco_find_num(pop_obj, "needs_cost").unwrap_or(0.0);
            }
        }

        let literacy = if prov_pop != 0.0 {
            prov_lit_w / prov_pop
        } else {
            0.0
        };
        prov_out.push(EcoProvince {
            id,
            name,
            population: prov_pop,
            literacy,
            rgo_good,
            rgo_income,
            rgo_workers,
            rgo_present,
        });
    }

    types.sort_by(|a, b| {
        b.population
            .partial_cmp(&a.population)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.ty.cmp(&b.ty))
    });
    prov_out.sort_by(|a, b| {
        b.population
            .partial_cmp(&a.population)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.id.partial_cmp(&b.id).unwrap_or(std::cmp::Ordering::Equal))
    });

    let literacy = if total_pop != 0.0 {
        total_lit_w / total_pop
    } else {
        0.0
    };
    let everyday = if total_pop != 0.0 {
        total_everyday_w / total_pop
    } else {
        0.0
    };
    let luxury = if total_pop != 0.0 {
        total_luxury_w / total_pop
    } else {
        0.0
    };

    EcoPops {
        total: total_pop,
        literacy,
        money: total_money,
        everyday,
        luxury,
        types,
        provinces: prov_out,
        artisans_pops,
        artisans_population,
        artisans_production_income,
        artisans_needs_cost,
    }
}

struct EcoRgoAgg {
    good: String,
    income: f64,
    workers: f64,
    provinces: f64,
}

struct EcoRgo {
    total_income: f64,
    total_workers: f64,
    by_good: Vec<EcoRgoAgg>,
}

fn eco_build_rgo(pops: Option<&EcoPops>) -> EcoRgo {
    let mut by_good: Vec<EcoRgoAgg> = Vec::new();
    if let Some(p) = pops {
        for prov in &p.provinces {
            if !prov.rgo_present || prov.rgo_good.is_empty() {
                continue;
            }
            if let Some(a) = by_good.iter_mut().find(|a| a.good == prov.rgo_good) {
                a.income += prov.rgo_income;
                a.workers += prov.rgo_workers;
                a.provinces += 1.0;
            } else {
                by_good.push(EcoRgoAgg {
                    good: prov.rgo_good.clone(),
                    income: prov.rgo_income,
                    workers: prov.rgo_workers,
                    provinces: 1.0,
                });
            }
        }
    }
    by_good.sort_by(|a, b| {
        b.income
            .partial_cmp(&a.income)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.good.cmp(&b.good))
    });
    let total_income: f64 = by_good.iter().map(|a| a.income).sum();
    let total_workers: f64 = by_good.iter().map(|a| a.workers).sum();
    EcoRgo {
        total_income,
        total_workers,
        by_good,
    }
}

fn write_f64_array(out: &mut String, arr: &[f64]) {
    out.push('[');
    for (i, n) in arr.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write_num(out, *n);
    }
    out.push(']');
}

fn write_market(out: &mut String, m: &EcoMarket) {
    out.push_str("{\"lastUpdate\":");
    json_str(out, &m.last_update);
    out.push_str(",\"historyPoints\":");
    write_num(out, m.history_points as f64);
    out.push_str(",\"prices\":[");
    for (i, p) in m.prices.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"good\":");
        json_str(out, &p.good);
        out.push_str(",\"price\":");
        write_num(out, p.price);
        out.push_str(",\"previous\":");
        write_num(out, p.previous);
        out.push_str(",\"change\":");
        write_num(out, p.change);
        out.push_str(",\"supply\":");
        write_num(out, p.supply);
        out.push_str(",\"worldPool\":");
        write_num(out, p.world_pool);
        out.push_str(",\"demand\":");
        write_num(out, p.demand);
        out.push_str(",\"sold\":");
        write_num(out, p.sold);
        out.push_str(",\"worldSold\":");
        write_num(out, p.world_sold);
        out.push_str(",\"playerBalance\":");
        write_num(out, p.player_balance);
        out.push_str(",\"history\":");
        write_f64_array(out, &p.history);
        out.push('}');
    }
    out.push_str("]}");
}

fn write_country(out: &mut String, c: &EcoCountry) {
    out.push_str("{\"tag\":");
    json_str(out, &c.tag);
    out.push_str(",\"money\":");
    write_num(out, c.money);
    out.push_str(",\"bankMoney\":");
    write_num(out, c.bank_money);
    out.push_str(",\"bankLent\":");
    write_num(out, c.bank_lent);
    out.push_str(",\"taxBase\":");
    write_num(out, c.tax_base);
    out.push_str(",\"taxRates\":{\"poor\":");
    write_num(out, c.poor_tax);
    out.push_str(",\"middle\":");
    write_num(out, c.middle_tax);
    out.push_str(",\"rich\":");
    write_num(out, c.rich_tax);
    out.push('}');
    out.push_str(",\"tariffs\":");
    write_num(out, c.tariffs);
    out.push_str(",\"maxTariff\":");
    write_num(out, c.max_tariff);
    out.push_str(",\"incomes\":");
    write_f64_array(out, &c.incomes);
    out.push_str(",\"expenses\":");
    write_f64_array(out, &c.expenses);
    out.push_str(",\"incomeTotal\":");
    write_num(out, c.income_total);
    out.push_str(",\"expenseTotal\":");
    write_num(out, c.expense_total);
    out.push_str(",\"balance\":");
    write_num(out, c.balance);
    out.push_str(",\"budgetHistory\":");
    write_f64_array(out, &c.budget_history);
    out.push_str(",\"stockpile\":{");
    for (i, (good, val)) in c.stockpile.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        json_str(out, good);
        out.push(':');
        write_num(out, *val);
    }
    out.push('}');
    out.push_str(",\"trade\":[");
    for (i, t) in c.trade.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"good\":");
        json_str(out, &t.good);
        out.push_str(",\"limit\":");
        write_num(out, t.limit);
        out.push_str(",\"buy\":");
        out.push_str(if t.buy { "true" } else { "false" });
        out.push_str(",\"automate\":");
        out.push_str(if t.automate { "true" } else { "false" });
        out.push('}');
    }
    out.push(']');
    out.push_str(",\"nationalFocus\":[");
    for (i, (focus, count)) in c.national_focus.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"focus\":");
        json_str(out, focus);
        out.push_str(",\"count\":");
        write_num(out, *count);
        out.push('}');
    }
    out.push(']');
    out.push_str(",\"stateCount\":");
    write_num(out, c.state_count);
    out.push_str(",\"stateSavings\":");
    write_num(out, c.state_savings);
    out.push_str(",\"stateInterest\":");
    write_num(out, c.state_interest);
    out.push('}');
}

fn write_production(
    out: &mut String,
    rgo: &EcoRgo,
    factories: &EcoFactories,
    pops: Option<&EcoPops>,
) {
    out.push_str("{\"rgo\":{\"totalIncome\":");
    write_num(out, rgo.total_income);
    out.push_str(",\"totalWorkers\":");
    write_num(out, rgo.total_workers);
    out.push_str(",\"byGood\":[");
    for (i, g) in rgo.by_good.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"good\":");
        json_str(out, &g.good);
        out.push_str(",\"income\":");
        write_num(out, g.income);
        out.push_str(",\"workers\":");
        write_num(out, g.workers);
        out.push_str(",\"provinces\":");
        write_num(out, g.provinces);
        out.push('}');
    }
    out.push_str("]},\"factories\":{\"count\":");
    write_num(out, factories.count);
    out.push_str(",\"levels\":");
    write_num(out, factories.levels);
    out.push_str(",\"totalIncome\":");
    write_num(out, factories.total_income);
    out.push_str(",\"totalSpending\":");
    write_num(out, factories.total_spending);
    out.push_str(",\"totalMoney\":");
    write_num(out, factories.total_money);
    out.push_str(",\"totalWorkers\":");
    write_num(out, factories.total_workers);
    out.push_str(",\"byType\":[");
    for (i, f) in factories.by_type.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"building\":");
        json_str(out, &f.building);
        out.push_str(",\"count\":");
        write_num(out, f.count);
        out.push_str(",\"levels\":");
        write_num(out, f.levels);
        out.push_str(",\"income\":");
        write_num(out, f.income);
        out.push_str(",\"spending\":");
        write_num(out, f.spending);
        out.push_str(",\"money\":");
        write_num(out, f.money);
        out.push_str(",\"workers\":");
        write_num(out, f.workers);
        out.push('}');
    }
    out.push_str("]},\"artisans\":{\"pops\":");
    let (ap, apop, api, anc) = match pops {
        Some(p) => (
            p.artisans_pops,
            p.artisans_population,
            p.artisans_production_income,
            p.artisans_needs_cost,
        ),
        None => (0.0, 0.0, 0.0, 0.0),
    };
    write_num(out, ap);
    out.push_str(",\"population\":");
    write_num(out, apop);
    out.push_str(",\"productionIncome\":");
    write_num(out, api);
    out.push_str(",\"needsCost\":");
    write_num(out, anc);
    out.push_str("}}");
}

fn write_pops(out: &mut String, p: &EcoPops) {
    out.push_str("{\"total\":");
    write_num(out, p.total);
    out.push_str(",\"literacy\":");
    write_num(out, p.literacy);
    out.push_str(",\"money\":");
    write_num(out, p.money);
    out.push_str(",\"everydayNeeds\":");
    write_num(out, p.everyday);
    out.push_str(",\"luxuryNeeds\":");
    write_num(out, p.luxury);
    out.push_str(",\"types\":[");
    for (i, t) in p.types.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let div = if t.population != 0.0 { t.population } else { 1.0 };
        out.push_str("{\"type\":");
        json_str(out, &t.ty);
        out.push_str(",\"population\":");
        write_num(out, t.population);
        out.push_str(",\"pops\":");
        write_num(out, t.pops);
        out.push_str(",\"literacy\":");
        write_num(out, t.literacy_weighted / div);
        out.push_str(",\"money\":");
        write_num(out, t.money);
        out.push_str(",\"everydayNeeds\":");
        write_num(out, t.everyday_weighted / div);
        out.push_str(",\"luxuryNeeds\":");
        write_num(out, t.luxury_weighted / div);
        out.push('}');
    }
    out.push_str("],\"provinces\":[");
    for (i, pr) in p.provinces.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"id\":");
        write_num(out, pr.id);
        out.push_str(",\"name\":");
        json_str(out, &pr.name);
        out.push_str(",\"population\":");
        write_num(out, pr.population);
        out.push_str(",\"literacy\":");
        write_num(out, pr.literacy);
        out.push_str(",\"rgoGood\":");
        json_str(out, &pr.rgo_good);
        out.push_str(",\"rgoIncome\":");
        write_num(out, pr.rgo_income);
        out.push_str(",\"rgoWorkers\":");
        write_num(out, pr.rgo_workers);
        out.push('}');
    }
    out.push_str("]}");
}

fn write_economy(out: &mut String, text: &str, player: &str) {
    let scan = eco_scan_top(text, player);
    let budget_history = eco_parse_f64_block(scan.budget_balance);
    let market = scan.worldmarket.and_then(eco_parse_market);
    let country = match scan.country {
        Some(c) => Some(eco_parse_country(c, player, budget_history)),
        None => None,
    };
    let pops = if scan.provinces.is_empty() {
        None
    } else {
        Some(eco_parse_pops(&scan.provinces))
    };
    let has_production = country.is_some() || pops.is_some();
    let rgo = eco_build_rgo(pops.as_ref());
    let empty_factories = eco_empty_factories();
    let factories_ref = match &country {
        Some(c) => &c.factories,
        None => &empty_factories,
    };
    let available = market.is_some() || country.is_some() || has_production || pops.is_some();

    out.push_str("{\"available\":");
    out.push_str(if available { "true" } else { "false" });
    out.push_str(",\"market\":");
    match &market {
        Some(m) => write_market(out, m),
        None => out.push_str("null"),
    };
    out.push_str(",\"country\":");
    match &country {
        Some(c) => write_country(out, c),
        None => out.push_str("null"),
    };
    out.push_str(",\"production\":");
    if has_production {
        write_production(out, &rgo, factories_ref, pops.as_ref());
    } else {
        out.push_str("null");
    }
    out.push_str(",\"pops\":");
    match &pops {
        Some(p) => write_pops(out, p),
        None => out.push_str("null"),
    };
    out.push('}');
}

fn parse_save_bytes(bytes: &[u8]) -> String {
    let text = decode_save(bytes);
    let head_len = text
        .char_indices()
        .find(|(i, _)| *i >= 4096)
        .map(|(i, _)| i)
        .unwrap_or(text.len());
    let head = &text[..head_len];
    let date = extract_meta(head, "date").unwrap_or_default();
    let player = extract_meta(head, "player").unwrap_or_default();

    let blocks = find_war_blocks(&text);
    let mut out = String::with_capacity(1024 + blocks.len() * 512);
    out.push_str("{\"date\":");
    json_str(&mut out, &date);
    out.push_str(",\"player\":");
    json_str(&mut out, &player);
    out.push_str(",\"wars\":[");
    for (i, (kind, content)) in blocks.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&parse_war(kind, content));
    }
    out.push_str("]");
    out.push_str(",\"economy\":");
    write_economy(&mut out, &text, &player);
    out.push('}');
    out
}
