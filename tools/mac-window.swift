// 画面の画像から文字を読み取り、渡した言葉がすべて写っているかを確かめる。
// swift tools/mac-window.swift 画像 言葉...
import AppKit
import Vision

let args = CommandLine.arguments
guard args.count > 2, let image = NSImage(contentsOfFile: args[1]),
    let picture = image.cgImage(forProposedRect: nil, context: nil, hints: nil)
else {
    print("::error::画面の画像を開けません")
    exit(2)
}
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["ja-JP", "en-US"]
request.usesLanguageCorrection = false
try VNImageRequestHandler(cgImage: picture).perform([request])
let text = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " / ")
let missing = args.dropFirst(2).filter { !text.contains($0) }
if missing.isEmpty {
    print("::notice::画面に出ていた文字: \(text)")
} else {
    print("::error::画面に「\(missing.joined(separator: "」「"))」がありません。読めた文字: \(text)")
    exit(1)
}
