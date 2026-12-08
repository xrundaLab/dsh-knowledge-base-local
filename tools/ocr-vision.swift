// OCR one page image with the macOS Vision framework.
//
//   ocr-vision <image.png>
//
// Prints a JSON array of {text, confidence, x, y, w, h}. Reading order:
// two-column pages are emitted column by column (left, then right) so lines
// from different columns are not interleaved; single-column pages stay
// top-to-bottom. Exit codes: 2 usage, 3 unreadable image, 4 OCR failure.
import Foundation
import Vision
import AppKit

guard CommandLine.arguments.count > 1 else {
    FileHandle.standardError.write("usage: ocr-vision <image>\n".data(using: .utf8)!)
    exit(2)
}

let path = CommandLine.arguments[1]
guard let image = NSImage(contentsOfFile: path),
      let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    FileHandle.standardError.write("cannot read image: \(path)\n".data(using: .utf8)!)
    exit(3)
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true
request.recognitionLanguages = ["zh-Hans", "en-US"]

let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
do {
    try handler.perform([request])
} catch {
    FileHandle.standardError.write("ocr failed: \(error)\n".data(using: .utf8)!)
    exit(4)
}

struct Line {
    let text: String
    let confidence: Double
    let x: Double
    let y: Double
    let w: Double
    let h: Double
}

var lines: [Line] = []
for observation in request.results ?? [] {
    guard let candidate = observation.topCandidates(1).first else { continue }
    let box = observation.boundingBox
    lines.append(Line(
        text: candidate.string,
        confidence: Double(candidate.confidence),
        x: Double(box.origin.x),
        y: Double(box.origin.y),
        w: Double(box.size.width),
        h: Double(box.size.height)
    ))
}

func topToBottom(_ a: Line, _ b: Line) -> Bool {
    if abs(a.y - b.y) > 0.01 { return a.y > b.y }
    return a.x < b.x
}

// A line is "full width" when it is clearly not part of either column.
var fullWidth = lines.filter { $0.w > 0.75 }
var left: [Line] = []
var right: [Line] = []
for line in lines where line.w <= 0.75 {
    let center = line.x + line.w / 2
    if center < 0.5 { left.append(line) } else { right.append(line) }
}
left.sort(by: topToBottom)
right.sort(by: topToBottom)
fullWidth.sort(by: topToBottom)

let twoColumn = left.count >= 3 && right.count >= 3 && Double(left.count) >= Double(lines.count) * 0.15 && Double(right.count) >= Double(lines.count) * 0.15
let ordered: [Line] = twoColumn ? (fullWidth + left + right) : lines.sorted(by: topToBottom)

var output: [[String: Any]] = []
for line in ordered {
    output.append([
        "text": line.text,
        "confidence": line.confidence,
        "x": line.x,
        "y": line.y,
        "w": line.w,
        "h": line.h,
    ])
}

let data = try JSONSerialization.data(withJSONObject: output, options: [])
print(String(data: data, encoding: .utf8)!)
