# The inference container: @yaks/face's service on Node, over ONNX Runtime and
# libvips. The `base` stage holds everything large (the models, the npm
# packages) and none of our code. A deploy keeps it as an image of its own,
# named by this file through that stage and what the stage copies
# (@yaks/cloudflare/image), so a change of code pushes only the files after it.
FROM python:3.14.6-slim AS weights
WORKDIR /models
RUN pip install --no-cache-dir onnx==1.21.0
COPY face/model.py face/yunet.json ./
RUN python model.py
ADD --checksum=sha256:a7933ea5330113b01c9b60351d8f4c33003f145d8470ac5f0e52ee2effe25c60 https://huggingface.co/fal/AuraFace-v1/resolve/af6d057c9b0ec4071d4c49c80e3539258798b609/glintr100.onnx ./auraface.onnx
# Cloudflare's registry times out committing one layer as large as this model,
# so it is kept in pieces, each a layer below, which @yaks/onnx/native joins.
RUN split -n 8 -d -a 1 auraface.onnx auraface.onnx.

FROM node:24.16.0-bookworm-slim AS base
WORKDIR /code
# The lock names only npm's packages, and its root entry is their package.json.
COPY onnx/package-lock.json ./onnx/
RUN cd onnx \
  && node -e "let fs = require('fs'); fs.writeFileSync('package.json', JSON.stringify(JSON.parse(fs.readFileSync('package-lock.json', 'utf8')).packages['']))" \
  && npm ci --omit=dev --ignore-scripts \
  && rm -rf node_modules/onnxruntime-node/bin/*/darwin node_modules/onnxruntime-node/bin/*/win32 node_modules/onnxruntime-node/bin/*/linux/arm64
# What Node reads of our own packages' package.json: a subpath is its file.
RUN echo '{"type":"module"}' > package.json \
  && mkdir -p node_modules/@yaks outside fp face \
  && for name in onnx outside fp; do \
    echo '{"type":"module","exports":{".":"./mod.ts","./*":"./*.ts"}}' > $name/package.json \
    && ln -s ../../$name node_modules/@yaks/$name || exit 1; \
  done
COPY --from=weights --chmod=0444 /models/yunet-*.onnx ./face/
COPY --from=weights --chmod=0444 /models/auraface.onnx.0 ./face/
COPY --from=weights --chmod=0444 /models/auraface.onnx.1 ./face/
COPY --from=weights --chmod=0444 /models/auraface.onnx.2 ./face/
COPY --from=weights --chmod=0444 /models/auraface.onnx.3 ./face/
COPY --from=weights --chmod=0444 /models/auraface.onnx.4 ./face/
COPY --from=weights --chmod=0444 /models/auraface.onnx.5 ./face/
COPY --from=weights --chmod=0444 /models/auraface.onnx.6 ./face/
COPY --from=weights --chmod=0444 /models/auraface.onnx.7 ./face/

FROM base
COPY fp/mod.ts fp/bites.ts ./fp/
COPY outside/mod.ts outside/http.ts ./outside/
COPY onnx/mod.ts onnx/native.ts onnx/image.ts ./onnx/
COPY face/serve.ts face/service.ts face/protocol.ts face/geometry.ts face/yunet.ts face/yunet.json face/tiles.ts face/auraface.ts face/align.ts ./face/
USER node
EXPOSE 8080
CMD ["node", "/code/face/serve.ts"]
