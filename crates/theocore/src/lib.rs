//! Theoシリーズの共通部品。約束は docs/Theocore-Build.md にある。
#[cfg(feature = "bridge")]
pub mod bridge;
#[cfg(feature = "history")]
pub mod history;
#[cfg(any(feature = "store", feature = "works"))]
mod name;
#[cfg(any(
    feature = "bridge",
    feature = "history",
    feature = "store",
    feature = "works"
))]
#[cfg_attr(not(any(feature = "store", feature = "history")), allow(dead_code))]
mod patient;
#[cfg(any(feature = "store", feature = "history", feature = "bridge"))]
#[cfg_attr(not(any(feature = "store", feature = "history")), allow(dead_code))]
mod shared;
#[cfg(any(feature = "store", feature = "history", feature = "bridge"))]
pub mod state;
#[cfg(feature = "store")]
pub mod store;
#[cfg(all(
    unix,
    any(
        feature = "history",
        feature = "store",
        feature = "works",
        feature = "bridge"
    )
))]
mod sync;
#[cfg(feature = "works")]
pub mod works;
