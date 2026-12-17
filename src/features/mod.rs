pub mod actions;
pub mod issue;
pub mod pr;
pub mod problem;

use crate::json;
use crate::repo::Failure;

pub(crate) fn fail(failure: &Failure) -> i32 {
    json::emit(&failure.json());
    1
}
