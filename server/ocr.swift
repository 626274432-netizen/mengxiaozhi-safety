import Foundation
import Vision
import AppKit
import PDFKit
import ImageIO

// Local-only OCR. Never opens a URL or executes document content.
struct Segment: Codable { let locator: String; let text: String }
struct Result: Codable { var segments: [Segment]; var warnings: [String] }
var result = Result(segments: [], warnings: [])
var totalCharacters = 0
func recognize(_ image: CGImage, prefix: String) throws {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = true
    try VNImageRequestHandler(cgImage: image).perform([request])
    let observations = (request.results ?? []).sorted {
        if abs($0.boundingBox.midY - $1.boundingBox.midY) > 0.012 { return $0.boundingBox.midY > $1.boundingBox.midY }
        return $0.boundingBox.minX < $1.boundingBox.minX
    }
    for (index, observation) in observations.enumerated() {
        guard let text = observation.topCandidates(1).first?.string, !text.isEmpty else { continue }
        if totalCharacters + text.count > 180000 { result.warnings.append("OCR文字超过上限，提取不完整。"); return }
        totalCharacters += text.count
        result.segments.append(Segment(locator: "\(prefix)·OCR行\(index + 1)", text: text))
    }
}
do {
    guard CommandLine.arguments.count == 2 else { throw NSError(domain: "OCR", code: 1) }
    let url = URL(fileURLWithPath: CommandLine.arguments[1])
    if let pdf = PDFDocument(url: url) {
        if pdf.isLocked { throw NSError(domain: "OCR", code: 2) }
        if pdf.pageCount > 40 { result.warnings.append("扫描PDF仅OCR前40页，提取不完整。") }
        for index in 0..<min(pdf.pageCount, 40) {
            try autoreleasepool {
                guard let page = pdf.page(at: index) else { return }
                let thumb = page.thumbnail(of: NSSize(width: 1800, height: 2400), for: .mediaBox)
                var rect = NSRect(origin: .zero, size: thumb.size)
                guard let cg = thumb.cgImage(forProposedRect: &rect, context: nil, hints: nil) else { return }
                try recognize(cg, prefix: "第\(index + 1)页")
            }
            if totalCharacters >= 180000 { break }
        }
    } else if let source = CGImageSourceCreateWithURL(url as CFURL, nil) {
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 4000, kCGImageSourceCreateThumbnailWithTransform: true]
        guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { throw NSError(domain: "OCR", code: 3) }
        if CGImageSourceGetCount(source) > 1 { result.warnings.append("多帧图片仅提取第一帧。") }
        try recognize(cg, prefix: "图片")
    } else { throw NSError(domain: "OCR", code: 4) }
    result.warnings.append("本机OCR提取；印章、手写签名与文字识别结果需人工对照原件确认。")
    let data = try JSONEncoder().encode(result)
    FileHandle.standardOutput.write(data)
} catch {
    FileHandle.standardError.write(Data("无法识别此文件。\n".utf8))
    exit(1)
}
