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
                self.parse_obj(true);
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
    out.push_str("]}");
    out
}
