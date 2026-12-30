//! Theoシリーズの共通部品。約束は docs/Theocore-Build.md にある。
#[cfg(any(feature = "shelf", feature = "store"))]
mod abreast;
#[cfg(feature = "assist")]
pub mod assist;
#[cfg(feature = "bridge")]
pub mod bridge;
#[cfg(feature = "history")]
pub mod history;
#[cfg(feature = "keys")]
pub mod keys;
#[cfg(any(feature = "store", feature = "works"))]
mod name;
#[cfg(any(
    feature = "keys",
    feature = "shelf",
    feature = "bridge",
    feature = "history",
    feature = "store",
    feature = "works"
))]
#[cfg_attr(not(any(feature = "store", feature = "history")), allow(dead_code))]
mod patient;
#[cfg(feature = "references")]
pub mod references;
#[cfg(any(
    feature = "store",
    feature = "history",
    feature = "bridge",
    feature = "shelf",
    feature = "keys"
))]
#[cfg_attr(not(any(feature = "store", feature = "history")), allow(dead_code))]
mod shared;
#[cfg(feature = "shelf")]
pub mod shelf;
#[cfg(any(feature = "store", feature = "history", feature = "bridge"))]
pub mod state;
#[cfg(feature = "store")]
pub mod store;
#[cfg(all(
    unix,
    any(
        feature = "keys",
        feature = "shelf",
        feature = "assist",
        feature = "history",
        feature = "store",
        feature = "works",
        feature = "bridge"
    )
))]
mod sync;
#[cfg(feature = "works")]
pub mod works;
