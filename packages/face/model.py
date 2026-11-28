import hashlib
import json
from pathlib import Path
from urllib.request import urlopen

import onnx
from onnx.utils import Extractor

source = json.loads(Path(__file__).with_name("yunet.json").read_text())
with urlopen(source["url"], timeout=25) as response:
    weights = response.read(512 * 1024)
if hashlib.sha256(weights).hexdigest() != source["sha256"]:
    raise ValueError("Unexpected YuNet weights")

Path("yunet-geometry.onnx").write_bytes(weights)

outputs = [
    f"{name}_{stride}"
    for name in ("cls", "obj", "bbox")
    for stride in (8, 16, 32)
]
model = onnx.load_from_string(weights)
boxes = Extractor(model).extract_model(["input"], outputs)
onnx.checker.check_model(boxes)
weights = boxes.SerializeToString()
digest = hashlib.sha256(weights).hexdigest()
if source["boxes"] and digest != source["boxes"]:
    raise ValueError(f"Unexpected digest for the boxes-only ONNX graph: {digest}")
Path("yunet-boxes.onnx").write_bytes(weights)
print(digest)
