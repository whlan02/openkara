//! Files the phone loads besides the socket: the `phone.html` entry of the
//! app's frontend build and streaming cover art.

use super::http::LIBRARY_ART_PREFIX;
use crate::catalog::artwork::{self, ArtworkRegistry};
use crate::commands::import::{get_cover_art, CoverArtSize};
use crate::source_host::SourceHost;
use std::sync::{Arc, OnceLock};
use tauri::{AppHandle, Manager};

static APP: OnceLock<AppHandle> = OnceLock::new();

pub fn set_app_handle(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

pub fn app() -> Option<&'static AppHandle> {
    APP.get()
}

/// `(content type, bytes)` of a build file. In development Tauri reads the
/// last `pnpm build` output from `dist/`.
pub fn build_file(path: &str) -> Option<(String, Vec<u8>)> {
    let asset = app()?.asset_resolver().get(path.to_owned())?;
    Some((asset.mime_type, asset.bytes))
}

pub async fn cover_art(key: &str) -> Option<(&'static str, Vec<u8>)> {
    let app = app()?;
    if let Some(hash) = key.strip_prefix(LIBRARY_ART_PREFIX) {
        let bytes = get_cover_art(app.state(), hash.to_owned(), Some(CoverArtSize::Preview))
            .await
            .ok()??;
        return Some((artwork::content_type(&bytes), bytes));
    }
    let data_root = app.path().app_data_dir().ok()?;
    let bytes = artwork::load(
        &app.state::<Arc<ArtworkRegistry>>(),
        &app.state::<SourceHost>(),
        &data_root,
        key,
    )
    .await?;
    Some((artwork::content_type(&bytes), bytes))
}
