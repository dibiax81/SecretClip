//! Language of the messages produced by the native side (errors shown in the interface,
//! Google sign-in page). The interface sets it at startup with the `set_lang` command.

use std::sync::atomic::{AtomicBool, Ordering};

static ENGLISH: AtomicBool = AtomicBool::new(false);

/// "it" → Italian, anything else → English.
pub fn set(lang: &str) {
    ENGLISH.store(lang != "it", Ordering::Relaxed);
}

pub fn is_en() -> bool {
    ENGLISH.load(Ordering::Relaxed)
}

/// Picks the text in the current language.
pub fn tr(it: &'static str, en: &'static str) -> &'static str {
    if is_en() {
        en
    } else {
        it
    }
}

/// `format!` in the current language: `trf!("italiano {}", "english {}", arg)`.
#[macro_export]
macro_rules! trf {
    ($it:literal, $en:literal $(, $arg:expr)* $(,)?) => {
        if $crate::i18n::is_en() { format!($en $(, $arg)*) } else { format!($it $(, $arg)*) }
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn switches_language() {
        set("it");
        assert_eq!(tr("ciao", "hello"), "ciao");
        assert_eq!(crate::trf!("{} note", "{} notes", 3), "3 note");
        set("en");
        assert_eq!(tr("ciao", "hello"), "hello");
        assert_eq!(crate::trf!("{} note", "{} notes", 3), "3 notes");
        set("it");
    }
}
