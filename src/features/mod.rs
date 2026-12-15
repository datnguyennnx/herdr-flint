pub mod issues;
pub mod preview;
pub mod repo;
pub mod status;

use crate::json;
use crate::repo::Failure;

pub(crate) fn fail(failure: &Failure) -> i32 {
    json::emit(&failure.json());
    1
}
