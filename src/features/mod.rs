pub mod issues;
pub mod pr_preview;
pub mod preview;
pub mod prs;
pub mod repo;
pub mod status;

use crate::json;
use crate::repo::Failure;

pub(crate) fn fail(failure: &Failure) -> i32 {
    json::emit(&failure.json());
    1
}
