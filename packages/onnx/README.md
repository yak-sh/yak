# @yaks/onnx

`run(model, inputs)` runs a CPU-compatible ONNX model and returns its named
output tensors. Supply the model URL and SHA-256 and the named, shaped input
tensors. The native runner verifies the weights and reuses up to two sessions.
The model's package decides how to prepare inputs and interpret outputs.

`@yaks/onnx/image` decodes the first frame of a raster image into oriented RGB
pixels and encodes a rectangle as a JPEG. The decoder accepts JPEG, PNG, WebP,
GIF, TIFF and the HEIF formats supported by its libvips build. It accepts up to
48 million decoded pixels.

yaks.app runs this code in a private Cloudflare Container. Its image keeps ONNX
Runtime and libvips outside the app Worker.
