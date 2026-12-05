import Foundation
import Vision
import AppKit
let args = Array(CommandLine.arguments.dropFirst())
let probe = VNRecognizeTextRequest()
probe.recognitionLevel = .accurate
if args.first == "--langs" { print((try? probe.supportedRecognitionLanguages()) ?? []); exit(0) }
for path in args {
  guard let img = NSImage(contentsOfFile: path), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { continue }
  let r = VNRecognizeTextRequest()
  r.recognitionLevel = .accurate
  r.recognitionLanguages = ["ar-SA", "en-US"]
  r.usesLanguageCorrection = false
  try? VNImageRequestHandler(cgImage: cg).perform([r])
  let text = (r.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
  try? text.write(toFile: path + ".txt", atomically: true, encoding: .utf8)
}
