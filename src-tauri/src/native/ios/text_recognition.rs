//! The text in an image, read by the Vision framework on the device (`image_text`), the same on
//! macOS and iOS. Lines come in the order Vision gives them, its best candidate for each.

use objc2::rc::autoreleasepool;
use objc2::runtime::{AnyObject, NSObjectProtocol};
use objc2::{AnyThread, sel};
use objc2_foundation::{NSArray, NSData, NSDictionary, NSString};
use objc2_pdf_kit::PDFDocument;
use objc2_vision::{
    VNImageOption, VNImageRequestHandler, VNRecognizeTextRequest, VNRequest,
    VNRequestTextRecognitionLevel,
};

use crate::image_text::Reader;
use crate::native::guarded;

pub(crate) struct Recognizer;

impl Reader for Recognizer {
    fn read(&mut self, image: &[u8]) -> Result<String, &'static str> {
        if image.starts_with(b"%PDF-") {
            return guarded("W_PDF_TEXT", || pdf_text(image)).ok_or("E_PDF_UNREADABLE");
        }
        guarded("W_IMAGE_TEXT_VISION", || Some(recognize(image)))
            .unwrap_or(Err("E_IMAGE_TEXT_NATIVE"))
    }
}

fn pdf_text(bytes: &[u8]) -> Option<String> {
    autoreleasepool(|_| {
        let data = NSData::with_bytes(bytes);
        // SAFETY: a fresh allocation, initialized with owned, immutable data.
        let document = unsafe { PDFDocument::initWithData(PDFDocument::alloc(), &data) }?;
        // SAFETY: this thread owns the document and never edits it.
        let count = unsafe {
            if document.isLocked() {
                return None;
            }
            document.pageCount()
        };
        let mut result = String::new();
        let mut remaining = crate::image_text::MAX_CHARS;
        // Bound work even for a document made entirely of blank pages.
        for index in 0..count.min(512) {
            let text = autoreleasepool(|_| {
                // SAFETY: the page is retained while read and index is below pageCount.
                unsafe { document.pageAtIndex(index)?.string() }.map(|s| s.to_string())
            });
            if let Some(text) = text {
                let start = result.len();
                result.extend(text.trim().chars().take(remaining));
                remaining -= result[start..].chars().count();
                if remaining <= 1 {
                    break;
                }
                if result.len() != start {
                    result.push('\n');
                    remaining -= 1;
                }
            }
        }
        Some(result)
    })
}

/// Called explicitly for one open page. Never feed the result back into the library index.
#[cfg(target_os = "macos")]
pub(crate) fn recognize_pdf_page(bytes: &[u8], number: u32) -> Result<String, &'static str> {
    use objc2_foundation::NSSize;
    use objc2_pdf_kit::PDFDisplayBox;
    let index = number.checked_sub(1).ok_or("E_PDF_PAGE")? as usize;
    guarded("W_PDF_RECOGNITION", || {
        autoreleasepool(|_| {
            let data = NSData::with_bytes(bytes);
            // SAFETY: This thread initializes and exclusively owns the immutable document.
            let doc = unsafe { PDFDocument::initWithData(PDFDocument::alloc(), &data) }?;
            // SAFETY: Page and document remain alive throughout rasterization. Validate
            // the page index before access and request a fixed-size crop box thumbnail.
            let bitmap = unsafe {
                if doc.isLocked() || index >= doc.pageCount() {
                    return None;
                }
                let page = doc.pageAtIndex(index)?;
                let bounds = page.boundsForBox(PDFDisplayBox::CropBox);
                if ![bounds.size.width, bounds.size.height]
                    .iter()
                    .all(|n| n.is_finite() && *n > 0.0)
                {
                    return None;
                }
                page.thumbnailOfSize_forBox(NSSize::new(1600.0, 1600.0), PDFDisplayBox::CropBox)
            };
            let image = bitmap.TIFFRepresentation()?;
            Some(recognize_data(&image))
        })
    })
    .ok_or("E_PDF_UNREADABLE")?
}

fn recognize(image: &[u8]) -> Result<String, &'static str> {
    autoreleasepool(|_| recognize_data(&NSData::with_bytes(image)))
}

fn recognize_data(data: &NSData) -> Result<String, &'static str> {
    autoreleasepool(|_| {
        let options = NSDictionary::<VNImageOption, AnyObject>::new();
        let handler = VNImageRequestHandler::initWithData_options(
            VNImageRequestHandler::alloc(),
            data,
            &options,
        );
        let request = VNRecognizeTextRequest::new();
        request.setRecognitionLevel(VNRequestTextRecognitionLevel::Accurate);
        request.setUsesLanguageCorrection(true);
        if request.respondsToSelector(sel!(setAutomaticallyDetectsLanguage:)) {
            request.setAutomaticallyDetectsLanguage(true);
        } else {
            let languages = NSArray::from_retained_slice(&[
                NSString::from_str("zh-Hans"),
                NSString::from_str("en-US"),
            ]);
            request.setRecognitionLanguages(&languages);
        }
        let requests = NSArray::<VNRequest>::from_slice(&[&request]);
        handler
            .performRequests_error(&requests)
            .map_err(|_| "E_IMAGE_TEXT_UNREADABLE")?;
        let lines: Vec<String> = request
            .results()
            .map(|observations| {
                observations
                    .iter()
                    .filter_map(|observation| {
                        observation
                            .topCandidates(1)
                            .firstObject()
                            .map(|candidate| candidate.string().to_string())
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(lines.join("\n"))
    })
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn reads_the_words_in_a_picture_of_text() {
        let image = include_bytes!("../../../tests/fixtures/image-text.png");
        let text = Recognizer.read(image).unwrap().to_lowercase();
        assert!(text.contains("invoice"), "read {} chars", text.len());
        assert!(text.contains("4471"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_one_rendered_page() {
        let data = include_bytes!("../../../tests/fixtures/report.pdf");
        let first = recognize_pdf_page(data, 1).unwrap().to_lowercase();
        let second = recognize_pdf_page(data, 2).unwrap().to_lowercase();
        assert!(first.contains("wetland"));
        assert!(!first.contains("outlook"));
        assert!(second.contains("outlook"));
        assert!(!second.contains("wetland"));
        assert!(recognize_pdf_page(data, 0).is_err());
        assert!(recognize_pdf_page(data, 3).is_err());
        assert!(recognize_pdf_page(b"%PDF-1.4", 1).is_err());
    }

    #[test]
    fn reads_both_pdf_pages_in_order() {
        let text = Recognizer
            .read(include_bytes!("../../../tests/fixtures/report.pdf"))
            .unwrap();
        assert!(text.find("Wetland").unwrap() < text.find("Outlook").unwrap());
        assert!(Recognizer.read(b"%PDF-1.4\nnot a document").is_err());
    }

    #[test]
    fn bytes_that_are_no_image_give_a_code() {
        assert!(Recognizer.read(b"not an image").is_err());
    }
}
