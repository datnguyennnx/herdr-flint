//! Zero-dependency JSON value, parser, and compact serializer for CLI features.

use crate::json;

#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Num(String),
    Str(String),
    Arr(Vec<Value>),
    Obj(Vec<(String, Value)>),
    #[allow(dead_code)]
    Raw(String),
}

impl Value {
    pub fn parse(input: &str) -> Result<Value, String> {
        let mut parser = Parser {
            input,
            pos: 0,
            depth: 0,
        };
        parser.skip_ws();
        if parser.peek().is_none() {
            return Err(parser.error("unexpected end of input"));
        }
        let value = parser.parse_value()?;
        parser.skip_ws();
        if parser.pos != input.len() {
            return Err(parser.error("trailing characters"));
        }
        Ok(value)
    }

    pub fn stringify(&self) -> String {
        let mut out = String::new();
        self.write_to(&mut out);
        out
    }

    fn write_to(&self, out: &mut String) {
        match self {
            Value::Null => out.push_str("null"),
            Value::Bool(true) => out.push_str("true"),
            Value::Bool(false) => out.push_str("false"),
            Value::Num(lexeme) => out.push_str(lexeme),
            Value::Str(text) => write_string(text, out),
            Value::Arr(items) => {
                out.push('[');
                for (index, item) in items.iter().enumerate() {
                    if index > 0 {
                        out.push(',');
                    }
                    item.write_to(out);
                }
                out.push(']');
            }
            Value::Obj(fields) => {
                out.push('{');
                for (index, (key, value)) in fields.iter().enumerate() {
                    if index > 0 {
                        out.push(',');
                    }
                    write_string(key, out);
                    out.push(':');
                    value.write_to(out);
                }
                out.push('}');
            }
            Value::Raw(text) => out.push_str(text),
        }
    }

    pub fn get(&self, key: &str) -> Option<&Value> {
        self.as_obj()?
            .iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value)
    }

    #[allow(dead_code)]
    pub fn obj_get_mut(&mut self, key: &str) -> Option<&mut Value> {
        match self {
            Value::Obj(fields) => fields
                .iter_mut()
                .find(|(name, _)| name == key)
                .map(|(_, value)| value),
            _ => None,
        }
    }

    pub fn get_str(&self, key: &str) -> Option<&str> {
        self.get(key)?.as_str()
    }

    pub fn get_u64(&self, key: &str) -> Option<u64> {
        self.get(key)?.as_u64()
    }

    pub fn get_bool(&self, key: &str) -> Option<bool> {
        self.get(key)?.as_bool()
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Value::Str(text) => Some(text.as_str()),
            _ => None,
        }
    }

    pub fn as_arr(&self) -> Option<&[Value]> {
        match self {
            Value::Arr(items) => Some(items.as_slice()),
            _ => None,
        }
    }

    pub fn as_obj(&self) -> Option<&[(String, Value)]> {
        match self {
            Value::Obj(fields) => Some(fields.as_slice()),
            _ => None,
        }
    }

    pub fn as_bool(&self) -> Option<bool> {
        match self {
            Value::Bool(value) => Some(*value),
            _ => None,
        }
    }

    pub fn as_u64(&self) -> Option<u64> {
        match self {
            Value::Num(lexeme) => lexeme.parse().ok(),
            _ => None,
        }
    }

    pub fn is_null(&self) -> bool {
        matches!(self, Value::Null)
    }
}

fn write_string(text: &str, out: &mut String) {
    out.push('"');
    out.push_str(&json::escape(text));
    out.push('"');
}

pub fn obj(fields: Vec<(&str, Value)>) -> Value {
    Value::Obj(
        fields
            .into_iter()
            .map(|(key, value)| (key.to_string(), value))
            .collect(),
    )
}

pub fn arr(items: Vec<Value>) -> Value {
    Value::Arr(items)
}

pub fn string(text: impl Into<String>) -> Value {
    Value::Str(text.into())
}

pub fn number(n: u64) -> Value {
    Value::Num(n.to_string())
}

#[allow(dead_code)]
pub fn raw(text: impl Into<String>) -> Value {
    Value::Raw(text.into())
}

pub fn opt_str(value: Option<&str>) -> Value {
    match value {
        Some(text) => Value::Str(text.to_string()),
        None => Value::Null,
    }
}

const MAX_DEPTH: usize = 128;

struct Parser<'a> {
    input: &'a str,
    pos: usize,
    depth: usize,
}

impl Parser<'_> {
    fn error(&self, message: &str) -> String {
        self.error_at(self.pos, message)
    }

    fn error_at(&self, pos: usize, message: &str) -> String {
        format!("invalid JSON at byte {}: {}", pos, message)
    }

    fn peek(&self) -> Option<u8> {
        self.input.as_bytes().get(self.pos).copied()
    }

    fn peek_char(&self) -> Option<char> {
        self.input[self.pos..].chars().next()
    }

    fn skip_ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.pos += 1;
        }
    }

    fn parse_value(&mut self) -> Result<Value, String> {
        self.skip_ws();
        if self.depth >= MAX_DEPTH {
            return Err(self.error("nesting too deep"));
        }
        self.depth += 1;
        let result = match self.peek() {
            Some(b'{') => self.parse_object(),
            Some(b'[') => self.parse_array(),
            Some(b'"') => self.parse_string().map(Value::Str),
            Some(b't') => self.expect_literal("true").map(|()| Value::Bool(true)),
            Some(b'f') => self.expect_literal("false").map(|()| Value::Bool(false)),
            Some(b'n') => self.expect_literal("null").map(|()| Value::Null),
            Some(b'-' | b'0'..=b'9') => self.parse_number(),
            Some(_) => Err(self.error("unexpected character")),
            None => Err(self.error("unexpected end of input")),
        };
        self.depth -= 1;
        result
    }

    fn expect_literal(&mut self, literal: &str) -> Result<(), String> {
        if self.input[self.pos..].starts_with(literal) {
            self.pos += literal.len();
            Ok(())
        } else {
            Err(self.error("invalid literal"))
        }
    }

    fn parse_number(&mut self) -> Result<Value, String> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek() {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => self.skip_digits(),
            _ => return Err(self.error("invalid number")),
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(self.error("invalid number"));
            }
            self.skip_digits();
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(self.error("invalid number"));
            }
            self.skip_digits();
        }
        Ok(Value::Num(self.input[start..self.pos].to_string()))
    }

    fn skip_digits(&mut self) {
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.pos += 1;
        }
    }

    fn parse_string(&mut self) -> Result<String, String> {
        self.pos += 1;
        let mut out = String::new();
        loop {
            match self.peek() {
                None => return Err(self.error("unterminated string")),
                Some(b'"') => {
                    self.pos += 1;
                    return Ok(out);
                }
                Some(b'\\') => {
                    self.pos += 1;
                    let escaped = self.parse_escape()?;
                    out.push(escaped);
                }
                Some(byte) if byte < 0x20 => return Err(self.error("control character in string")),
                Some(_) => {
                    let character = self
                        .peek_char()
                        .ok_or_else(|| self.error("invalid UTF-8 in string"))?;
                    out.push(character);
                    self.pos += character.len_utf8();
                }
            }
        }
    }

    fn parse_escape(&mut self) -> Result<char, String> {
        let Some(escaped) = self.peek() else {
            return Err(self.error("unterminated escape"));
        };
        self.pos += 1;
        match escaped {
            b'"' => Ok('"'),
            b'\\' => Ok('\\'),
            b'/' => Ok('/'),
            b'b' => Ok('\u{0008}'),
            b'f' => Ok('\u{000c}'),
            b'n' => Ok('\n'),
            b'r' => Ok('\r'),
            b't' => Ok('\t'),
            b'u' => self.parse_unicode_escape(),
            _ => Err(self.error("invalid escape")),
        }
    }

    fn parse_unicode_escape(&mut self) -> Result<char, String> {
        let first = self.parse_hex4()?;
        let scalar = if (0xD800..=0xDBFF).contains(&first) {
            if self.peek() != Some(b'\\') {
                return Err(self.error("unpaired high surrogate"));
            }
            self.pos += 1;
            if self.peek() != Some(b'u') {
                return Err(self.error("unpaired high surrogate"));
            }
            self.pos += 1;
            let second = self.parse_hex4()?;
            if !(0xDC00..=0xDFFF).contains(&second) {
                return Err(self.error("invalid low surrogate"));
            }
            0x10000 + ((first as u32 - 0xD800) << 10) + (second as u32 - 0xDC00)
        } else if (0xDC00..=0xDFFF).contains(&first) {
            return Err(self.error("unexpected low surrogate"));
        } else {
            first as u32
        };
        char::from_u32(scalar).ok_or_else(|| self.error("invalid unicode scalar"))
    }

    fn parse_hex4(&mut self) -> Result<u16, String> {
        let start = self.pos;
        let bytes = self.input.as_bytes();
        if start + 4 > bytes.len() {
            return Err(self.error_at(start, "truncated unicode escape"));
        }
        let mut value: u16 = 0;
        for offset in 0..4 {
            let digit = match bytes[start + offset] {
                byte @ b'0'..=b'9' => u16::from(byte - b'0'),
                byte @ b'a'..=b'f' => u16::from(byte - b'a' + 10),
                byte @ b'A'..=b'F' => u16::from(byte - b'A' + 10),
                _ => return Err(self.error_at(start + offset, "invalid unicode escape")),
            };
            value = (value << 4) | digit;
        }
        self.pos = start + 4;
        Ok(value)
    }

    fn parse_object(&mut self) -> Result<Value, String> {
        self.pos += 1;
        let mut fields = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(Value::Obj(fields));
        }
        loop {
            self.skip_ws();
            if self.peek() != Some(b'"') {
                return Err(self.error("expected object key"));
            }
            let key = self.parse_string()?;
            self.skip_ws();
            if self.peek() != Some(b':') {
                return Err(self.error("expected ':'"));
            }
            self.pos += 1;
            let value = self.parse_value()?;
            fields.push((key, value));
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(Value::Obj(fields));
                }
                _ => return Err(self.error("expected ',' or '}'")),
            }
        }
    }

    fn parse_array(&mut self) -> Result<Value, String> {
        self.pos += 1;
        let mut items = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(Value::Arr(items));
        }
        loop {
            let item = self.parse_value()?;
            items.push(item);
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    return Ok(Value::Arr(items));
                }
                _ => return Err(self.error("expected ',' or ']'")),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_stringifies_nested_object_and_array() {
        let input = r#"{"ok":true,"count":3,"items":[{"id":1,"tags":["a","b"]},null]}"#;
        let value = Value::parse(input).unwrap();
        assert_eq!(value.stringify(), input);
        assert_eq!(value.get("ok"), Some(&Value::Bool(true)));
        assert_eq!(value.get("count").and_then(Value::as_u64), Some(3));
        let items = value.get("items").and_then(Value::as_arr).unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].get("tags").unwrap().stringify(), r#"["a","b"]"#);
        assert!(items[1].is_null());
    }

    #[test]
    fn parses_whitespace_between_tokens() {
        let value = Value::parse(" { \"a\" : [ 1 , 2 ] } \n").unwrap();
        assert_eq!(value.stringify(), r#"{"a":[1,2]}"#);
    }

    #[test]
    fn parses_unicode_escapes_and_surrogate_pairs() {
        let value = Value::parse(r#""caf\u00e9 \ud83d\ude00""#).unwrap();
        assert_eq!(value.as_str(), Some("café 😀"));
        assert_eq!(string("café 😀").stringify(), "\"café 😀\"");
    }

    #[test]
    fn string_escapes_round_trip() {
        let value = string("quote \" backslash \\ newline \n tab \t");
        let encoded = value.stringify();
        assert_eq!(Value::parse(&encoded).unwrap(), value);
        assert_eq!(
            Value::parse(r#""a\/b\b\f\r""#).unwrap().as_str(),
            Some("a/b\u{0008}\u{000c}\r")
        );
    }

    #[test]
    fn raw_values_pass_through_untouched() {
        let value = obj(vec![
            ("big", raw("123456789012345678901234567890")),
            ("script", raw("[1,2,]")),
        ]);
        assert_eq!(
            value.stringify(),
            r#"{"big":123456789012345678901234567890,"script":[1,2,]}"#
        );
    }

    #[test]
    fn numbers_keep_their_lexeme() {
        let value = Value::parse("[-0, 1.50, 1e10, 42]").unwrap();
        let items = value.as_arr().unwrap();
        assert_eq!(items[1].stringify(), "1.50");
        assert_eq!(items[2].stringify(), "1e10");
        assert_eq!(items[3].as_u64(), Some(42));
        assert_eq!(items[1].as_u64(), None);
        assert_eq!(items[0].as_u64(), None);
    }

    #[test]
    fn accessors_return_none_for_wrong_types_or_missing_keys() {
        let value = Value::parse(r#"{"s":"hi","b":false,"a":[1],"n":null}"#).unwrap();
        assert_eq!(value.get_str("s"), Some("hi"));
        assert_eq!(value.get_bool("b"), Some(false));
        assert_eq!(value.get_u64("missing"), None);
        assert_eq!(value.get_str("b"), None);
        assert_eq!(value.as_str(), None);
        assert_eq!(value.as_arr(), None);
        assert!(value.get("n").unwrap().is_null());
        assert_eq!(value.get("n").unwrap().get_str("x"), None);
    }

    #[test]
    fn constructors_build_expected_json() {
        let value = obj(vec![
            ("name", string("demo")),
            ("count", number(2)),
            ("maybe", opt_str(None)),
            ("present", opt_str(Some("yes"))),
            ("tags", arr(vec![string("a"), number(1)])),
        ]);
        assert_eq!(
            value.stringify(),
            r#"{"name":"demo","count":2,"maybe":null,"present":"yes","tags":["a",1]}"#
        );
    }

    #[test]
    fn mutating_an_object_updates_the_field() {
        let mut value = Value::parse(r#"{"a":1}"#).unwrap();
        *value.obj_get_mut("a").unwrap() = number(2);
        assert_eq!(value.stringify(), r#"{"a":2}"#);
        assert!(value.obj_get_mut("missing").is_none());
    }

    #[test]
    fn empty_input_is_an_error() {
        assert!(Value::parse("").is_err());
        assert!(Value::parse("   \n").is_err());
    }

    #[test]
    fn invalid_json_is_rejected() {
        let cases = [
            "{",
            "[1,]",
            r#"{"a":1,}"#,
            r#"{"a":}"#,
            r#"{a:1}"#,
            "\"unterminated",
            "\"bad \\q escape\"",
            "\"bad \\ud83d surrogate\"",
            "\"bad \\ude00 low\"",
            "\"control \u{0001}\"",
            "tru",
            "nul",
            "01",
            "1.",
            "1e",
            "-",
            "{} extra",
            "[1] [2]",
        ];
        for case in cases {
            assert!(Value::parse(case).is_err(), "expected error for {case:?}");
        }
    }

    #[test]
    fn malformed_unicode_escapes_report_errors_without_panicking() {
        let cases = [
            r#""\u""#,
            "\"\\u123",
            r#""\u1""#,
            r#""\u12g4""#,
            r#""\uZZZZ""#,
            r#""\u000éabc""#,
            "\"café\\u12g4\"",
            "\"café\\u000éabc\"",
            "\"\\uD83D\\uDE0\"",
            "\"\\uD83D\\uZZZZ\"",
            "\"\\uD800\\u0041\"",
            "\"\\uD83D\"",
            "\"\\uDE00\"",
        ];
        for case in cases {
            let error = Value::parse(case).expect_err(case);
            assert!(
                error.starts_with("invalid JSON at byte "),
                "{case:?}: {error}"
            );
        }
    }

    #[test]
    fn surrogate_pairs_validate_strictly() {
        assert_eq!(
            Value::parse(r#""\uD83D\uDE00""#).unwrap().as_str(),
            Some("😀")
        );
        assert_eq!(Value::parse(r#""\u0000""#).unwrap().as_str(), Some("\0"));
        assert_eq!(
            Value::parse(r#""\uFFFF""#).unwrap().as_str(),
            Some("\u{ffff}")
        );
        for case in [
            r#""\uD800""#,
            r#""\uDFFF""#,
            r#""\uD800\uD800""#,
            r#""\uD800x""#,
            r#""\uDC00\uD800""#,
        ] {
            assert!(Value::parse(case).is_err(), "expected error for {case:?}");
        }
    }

    #[test]
    fn rejects_excessive_nesting_depth() {
        let ok = format!("{}1{}", "[".repeat(100), "]".repeat(100));
        assert!(Value::parse(&ok).is_ok());
        let bad = format!("{}1{}", "[".repeat(200), "]".repeat(200));
        let error = Value::parse(&bad).unwrap_err();
        assert!(error.contains("nesting too deep"), "{error}");
        let objects = format!("{}1{}", r#"{"a":"#.repeat(200), "}".repeat(200));
        assert!(Value::parse(&objects).is_err());
    }

    #[test]
    fn malformed_corpus_is_deterministic() {
        let corpus = [
            r#"{"a":"\u12g4"}"#,
            r#"["\uD83D"]"#,
            r#"{"a":"\u000éabc"}"#,
            r#"{"a":[1,]}"#,
            r#"{"a":tru}"#,
            "\"\\u12\"",
        ];
        for input in corpus {
            let first = Value::parse(input).unwrap_err();
            let second = Value::parse(input).unwrap_err();
            assert_eq!(first, second);
            assert!(first.starts_with("invalid JSON at byte "), "{first}");
        }
    }
}
