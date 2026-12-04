#[cfg(not(target_os = "linux"))]
use arboard::{Clipboard, Error};
use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::AppHandle;

#[cfg(not(target_os = "macos"))]
const GRAPH_FORMAT: &str = "application/x-project-graph-copy-id";

#[derive(Serialize)]
pub struct ClipboardContent {
    text: Option<String>,
    html: Option<String>,
    uri: Option<String>,
    files: Vec<String>,
}

#[cfg(not(target_os = "linux"))]
fn available<T>(value: Result<T, Error>) -> Result<Option<T>, String> {
    match value {
        Ok(value) => Ok(Some(value)),
        Err(Error::ContentNotAvailable | Error::ConversionFailure) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub async fn read_stage_clipboard(app: AppHandle) -> Result<ClipboardContent, String> {
    #[cfg(target_os = "linux")]
    return on_main_thread(app, platform::read_content).await;
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        tauri::async_runtime::spawn_blocking(read_content)
            .await
            .map_err(|error| error.to_string())?
    }
}

#[cfg(not(target_os = "linux"))]
fn read_content() -> Result<ClipboardContent, String> {
    let mut clipboard = Clipboard::new().map_err(|error| error.to_string())?;
    Ok(ClipboardContent {
        text: available(clipboard.get().text())?,
        html: available(clipboard.get().html())?,
        #[cfg(target_os = "macos")]
        uri: platform::read_url(),
        #[cfg(not(target_os = "macos"))]
        uri: None,
        files: available(clipboard.get().file_list())?
            .unwrap_or_default()
            .into_iter()
            .filter_map(|path| path.into_os_string().into_string().ok())
            .collect(),
    })
}

#[tauri::command]
pub async fn read_stage_clipboard_image(app: AppHandle) -> Result<tauri::ipc::Response, String> {
    #[cfg(target_os = "linux")]
    return on_main_thread(app, platform::read_image).await;
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        tauri::async_runtime::spawn_blocking(|| {
            #[cfg(target_os = "macos")]
            if let Some(image) = platform::read_png()? {
                return Ok(image);
            }
            let mut clipboard = Clipboard::new().map_err(|error| error.to_string())?;
            let image = match clipboard.get_image() {
                Ok(image) => image,
                Err(Error::ContentNotAvailable) => return Ok(tauri::ipc::Response::new(Vec::new())),
                Err(error) => return Err(error.to_string()),
            };
            let mut bytes = image_response_header(image.width, image.height)?;
            bytes.extend(image.bytes.as_ref());
            Ok(tauri::ipc::Response::new(bytes))
        })
        .await
        .map_err(|error| error.to_string())?
    }
}

fn image_response_header(width: usize, height: usize) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 || width > 16384 || height > 16384
        || width * height > 64 * 1024 * 1024
    {
        return Err("Clipboard image dimensions are unsupported".into());
    }
    let mut bytes = Vec::with_capacity(8 + width * height * 4);
    bytes.extend((width as u32).to_le_bytes());
    bytes.extend((height as u32).to_le_bytes());
    Ok(bytes)
}

#[tauri::command]
pub async fn read_stage_copy_id(app: AppHandle) -> Result<Option<String>, String> {
    on_main_thread(app, platform::read_id).await
}

#[tauri::command]
pub async fn write_stage_clipboard(
    app: AppHandle,
    request: Request<'_>,
) -> Result<(), String> {
    let id = request
        .headers()
        .get("x-project-graph-copy-id")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_owned();
    if id.len() != 36 || !id.bytes().all(|byte| byte.is_ascii_hexdigit() || byte == b'-') {
        return Err("Invalid Project Graph clipboard ID".into());
    }
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected clipboard bytes".into());
    };
    let (text, png) = if request
        .headers()
        .get("x-project-graph-format")
        .is_some_and(|value| value == "png")
    {
        (String::new(), Some(bytes.clone()))
    } else {
        (String::from_utf8(bytes.clone()).map_err(|error| error.to_string())?, None)
    };
    let window_app = app.clone();
    on_main_thread(app, move || platform::write(&window_app, &id, &text, png)).await
}

async fn on_main_thread<T: Send + 'static>(
    app: AppHandle,
    action: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = send.send(action());
    })
    .map_err(|error| error.to_string())?;
    receive.await.map_err(|error| error.to_string())?
}

#[cfg(target_os = "macos")]
mod platform {
    use super::image_response_header;
    use objc2::{runtime::ProtocolObject, AnyThread};
    use objc2_app_kit::{
        NSImage, NSPasteboard, NSPasteboardItem, NSPasteboardTypePNG, NSPasteboardTypeString,
        NSPasteboardTypeTIFF, NSPasteboardTypeURL,
    };
    use objc2_foundation::{NSArray, NSData, NSString};

    const COPY_ID_TYPE: &str = "org.graphif.project-graph.copy-id";

    pub fn read_id() -> Result<Option<String>, String> {
        Ok(NSPasteboard::generalPasteboard()
            .stringForType(&NSString::from_str(COPY_ID_TYPE))
            .map(|value| value.to_string()))
    }

    pub fn read_url() -> Option<String> {
        NSPasteboard::generalPasteboard()
            .stringForType(unsafe { NSPasteboardTypeURL })
            .map(|url| url.to_string())
    }

    pub fn read_png() -> Result<Option<tauri::ipc::Response>, String> {
        let Some(data) = NSPasteboard::generalPasteboard().dataForType(unsafe { NSPasteboardTypePNG })
        else {
            return Ok(None);
        };
        let data = data.to_vec();
        let image = tauri::image::Image::from_bytes(&data).map_err(|error| error.to_string())?;
        let mut bytes = image_response_header(image.width() as usize, image.height() as usize)?;
        bytes.extend(image.rgba());
        Ok(Some(tauri::ipc::Response::new(bytes)))
    }

    pub fn write(_: &tauri::AppHandle, id: &str, text: &str, png: Option<Vec<u8>>) -> Result<(), String> {
        let item = NSPasteboardItem::new();
        let prepared = if let Some(png) = png {
            let data = NSData::from_vec(png);
            let tiff = NSImage::initWithData(NSImage::alloc(), &data)
                .and_then(|image| image.TIFFRepresentation());
            if let Some(tiff) = tiff {
                item.setData_forType(&tiff, unsafe { NSPasteboardTypeTIFF });
            }
            item.setData_forType(&data, unsafe { NSPasteboardTypePNG })
        } else {
            item.setString_forType(&NSString::from_str(text), unsafe { NSPasteboardTypeString })
        };
        if !prepared || !item.setString_forType(&NSString::from_str(id), &NSString::from_str(COPY_ID_TYPE)) {
            return Err("Could not prepare clipboard data".into());
        }
        let clipboard = NSPasteboard::generalPasteboard();
        clipboard.clearContents();
        if !clipboard.writeObjects(&NSArray::from_retained_slice(&[ProtocolObject::from_retained(item)])) {
            return Err("Could not write clipboard data".into());
        }
        Ok(())
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::{image_response_header, ClipboardContent, GRAPH_FORMAT};
    use gtk::{gdk, prelude::*, Clipboard, TargetEntry, TargetFlags};

    fn clipboard() -> Result<Clipboard, String> {
        gdk::Display::default()
            .map(|display| Clipboard::for_display(&display, &gdk::SELECTION_CLIPBOARD))
            .ok_or_else(|| "No desktop clipboard".into())
    }

    pub fn read_id() -> Result<Option<String>, String> {
        Ok(clipboard()?
            .wait_for_contents(&gdk::Atom::intern(GRAPH_FORMAT))
            .and_then(|data| String::from_utf8(data.data()).ok()))
    }

    pub fn read_content() -> Result<ClipboardContent, String> {
        let clipboard = clipboard()?;
        let mut uris = clipboard.wait_for_uris();
        if uris.is_empty() {
            if let Some(data) = clipboard.wait_for_contents(&gdk::Atom::intern("x-special/gnome-copied-files")) {
                if let Ok(text) = String::from_utf8(data.data()) {
                    uris.extend(text.lines().skip(1).filter(|line| !line.is_empty()).map(gtk::glib::GString::from));
                }
            }
        }
        let files = uris
            .iter()
            .filter_map(|uri| {
                gtk::glib::filename_from_uri(&uri)
                    .ok()
                    .and_then(|(path, _)| path.into_os_string().into_string().ok())
            })
            .collect();
        Ok(ClipboardContent {
            text: clipboard.wait_for_text().map(|text| text.to_string()),
            html: clipboard
                .wait_for_contents(&gdk::Atom::intern("text/html"))
                .and_then(|data| String::from_utf8(data.data()).ok()),
            uri: uris.first().map(ToString::to_string),
            files,
        })
    }

    pub fn read_image() -> Result<tauri::ipc::Response, String> {
        let Some(image) = clipboard()?.wait_for_image() else {
            return Ok(tauri::ipc::Response::new(Vec::new()));
        };
        let (width, height) = (image.width() as usize, image.height() as usize);
        let mut bytes = image_response_header(width, height)?;
        let pixels = image.read_pixel_bytes();
        let channels = image.n_channels() as usize;
        if channels != 3 && channels != 4 {
            return Err("Unsupported clipboard image format".into());
        }
        for row in pixels.chunks(image.rowstride() as usize).take(height) {
            for pixel in row.chunks_exact(channels).take(width) {
                bytes.extend([pixel[0], pixel[1], pixel[2], pixel.get(3).copied().unwrap_or(255)]);
            }
        }
        Ok(tauri::ipc::Response::new(bytes))
    }

    pub fn write(_: &tauri::AppHandle, id: &str, text: &str, png: Option<Vec<u8>>) -> Result<(), String> {
        let clipboard = clipboard()?;
        let mut targets = vec![TargetEntry::new(GRAPH_FORMAT, TargetFlags::empty(), 0)];
        if png.is_some() {
            targets.push(TargetEntry::new("image/png", TargetFlags::empty(), 1));
        } else {
            for target in ["UTF8_STRING", "text/plain;charset=utf-8", "text/plain"] {
                targets.push(TargetEntry::new(target, TargetFlags::empty(), 2));
            }
        }
        let id = id.as_bytes().to_vec();
        let text = text.to_owned();
        if !clipboard.set_with_data(&targets, move |_, selection, info| match info {
            0 => selection.set(&gdk::Atom::intern(GRAPH_FORMAT), 8, &id),
            1 => {
                if let Some(png) = &png {
                    selection.set(&gdk::Atom::intern("image/png"), 8, png);
                }
            }
            _ => {
                selection.set_text(&text);
            }
        }) {
            return Err("Could not write clipboard data".into());
        }
        Ok(())
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use super::GRAPH_FORMAT;
    use tauri::Manager;
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::{HANDLE, HGLOBAL, HWND},
            System::{
                DataExchange::{
                    CloseClipboard, EmptyClipboard, GetClipboardData, IsClipboardFormatAvailable,
                    OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
                },
                Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE},
                Ole::{CF_DIBV5, CF_UNICODETEXT},
            },
        },
    };

    struct OpenedClipboard;

    impl OpenedClipboard {
        fn open(owner: HWND) -> Result<Self, String> {
            unsafe { OpenClipboard(Some(owner)) }.map_err(|error| error.to_string())?;
            Ok(Self)
        }
    }

    impl Drop for OpenedClipboard {
        fn drop(&mut self) {
            let _ = unsafe { CloseClipboard() };
        }
    }

    fn format(name: &str) -> Result<u32, String> {
        let name: Vec<u16> = name.encode_utf16().chain([0]).collect();
        let format = unsafe { RegisterClipboardFormatW(PCWSTR(name.as_ptr())) };
        (format != 0)
            .then_some(format)
            .ok_or_else(|| "Could not register clipboard format".into())
    }

    fn set(format: u32, data: &[u8]) -> Result<(), String> {
        use windows::Win32::Foundation::GlobalFree;

        let memory = unsafe { GlobalAlloc(GMEM_MOVEABLE, data.len()) }
            .map_err(|error| error.to_string())?;
        let target = unsafe { GlobalLock(memory) };
        if target.is_null() {
            let _ = unsafe { GlobalFree(Some(memory)) };
            return Err("Could not allocate clipboard data".into());
        }
        // GlobalAlloc 可写的长度与 data 相同，且内存在 GlobalUnlock 之前保持锁定。
        unsafe { std::ptr::copy_nonoverlapping(data.as_ptr(), target.cast(), data.len()) };
        let _ = unsafe { GlobalUnlock(memory) };
        if let Err(error) = unsafe { SetClipboardData(format, Some(HANDLE(memory.0))) } {
            let _ = unsafe { GlobalFree(Some(memory)) };
            return Err(error.to_string());
        }
        Ok(())
    }

    pub fn read_id() -> Result<Option<String>, String> {
        let format = format(GRAPH_FORMAT)?;
        if unsafe { IsClipboardFormatAvailable(format) }.is_err() {
            return Ok(None);
        }
        let _clipboard = OpenedClipboard::open(HWND::default())?;
        let handle = unsafe { GetClipboardData(format) }.map_err(|error| error.to_string())?;
        let memory = HGLOBAL(handle.0);
        let len = unsafe { GlobalSize(memory) };
        if len < 36 {
            return Ok(None);
        }
        let source = unsafe { GlobalLock(memory) };
        if source.is_null() {
            return Err("Could not read clipboard ID".into());
        }
        let id = std::str::from_utf8(unsafe { std::slice::from_raw_parts(source.cast(), 36) })
            .ok()
            .map(str::to_owned);
        let _ = unsafe { GlobalUnlock(memory) };
        Ok(id)
    }

    pub fn write(
        app: &tauri::AppHandle,
        id: &str,
        text: &str,
        png: Option<Vec<u8>>,
    ) -> Result<(), String> {
        let clipboard_format = format(GRAPH_FORMAT)?;
        let image = png
            .map(|png| {
                let image = tauri::image::Image::from_bytes(&png)
                    .map_err(|error| error.to_string())?;
                // 同时提供 DIBV5 和 PNG，供只读取标准 Windows 位图的应用粘贴。
                let mut dib = Vec::with_capacity(124 + image.rgba().len());
                dib.extend(124_u32.to_le_bytes());
                dib.extend(image.width().to_le_bytes());
                dib.extend((-(image.height() as i32)).to_le_bytes());
                dib.extend(1_u16.to_le_bytes());
                dib.extend(32_u16.to_le_bytes());
                dib.extend(3_u32.to_le_bytes());
                dib.extend((image.rgba().len() as u32).to_le_bytes());
                dib.resize(40, 0);
                for mask in [0x00ff0000_u32, 0x0000ff00, 0x000000ff, 0xff000000, 0x73524742] {
                    dib.extend(mask.to_le_bytes());
                }
                dib.resize(124, 0);
                for rgba in image.rgba().chunks_exact(4) {
                    dib.extend([rgba[2], rgba[1], rgba[0], rgba[3]]);
                }
                Ok::<_, String>((format("PNG")?, png, dib))
            })
            .transpose()?;
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "No main window".to_owned())?;
        let _clipboard = OpenedClipboard::open(window.hwnd().map_err(|error| error.to_string())?)?;
        unsafe { EmptyClipboard() }.map_err(|error| error.to_string())?;
        if let Some((png_format, png, dib)) = image {
            set(png_format, &png)?;
            set(u32::from(CF_DIBV5.0), &dib)?;
        } else {
            let data: Vec<u8> = text
                .encode_utf16()
                .chain([0])
                .flat_map(u16::to_le_bytes)
                .collect();
            set(u32::from(CF_UNICODETEXT.0), &data)?;
        }
        set(clipboard_format, id.as_bytes())
    }
}
