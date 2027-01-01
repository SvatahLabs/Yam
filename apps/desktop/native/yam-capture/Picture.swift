// yam-capture's pictures: whether two are the same, and one as JPEG. Memory in, memory out: no screen, no file.

import CoreGraphics
import Foundation
import ImageIO

/// A frame's pixels in this process's own memory: 8-bit BGRA, rows one after another with nothing between.
struct Picture {
  let width: Int
  let height: Int
  let pixels: Data

  /// A copy of `height` rows that start `bytesPerRow` apart, as the system's buffers have them.
  init?(base: UnsafeRawPointer, width: Int, height: Int, bytesPerRow: Int) {
    let row = width * 4
    guard width > 0, height > 0, bytesPerRow >= row else { return nil }
    var copy = Data(capacity: row * height)
    for y in 0..<height { copy.append(base.advanced(by: y * bytesPerRow).assumingMemoryBound(to: UInt8.self), count: row) }
    self.width = width
    self.height = height
    pixels = copy
  }

  /// Every pixel equal. A new picture of the same thing is not a change.
  func same(as other: Picture) -> Bool {
    width == other.width && height == other.height && pixels == other.pixels
  }

  /// As JPEG by the system's ImageIO, with no metadata of ours in it.
  func jpeg(quality: Double = 0.8) -> Data? {
    let out = NSMutableData()
    guard
      let space = CGColorSpace(name: CGColorSpace.sRGB),
      let provider = CGDataProvider(data: pixels as CFData),
      let image = CGImage(
        width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4, space: space,
        bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue),
        provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent),
      let destination = CGImageDestinationCreateWithData(out, "public.jpeg" as CFString, 1, nil)
    else { return nil }
    CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    return CGImageDestinationFinalize(destination) ? out as Data : nil
  }
}
