## Installed tools

Preinstalled:

    Rust 1.98.1      with wasm32-unknown-unknown, wasm-bindgen 0.2.128,
                     wasm-opt 132
    Python 3.13.15   with pip, pypdf, pdfplumber, python-docx, openpyxl,
                     python-pptx, pandas and Pillow
    pandoc           document format conversion
    poppler-utils    pdftotext, pdftoppm, pdfinfo and other PDF utilities
    LibreOffice      Writer, Calc and Impress, run with --headless
    Go 1.27.1        GOOS=js GOARCH=wasm, and lib/wasm/wasm_exec.js beside it
    Zig 0.16.0       and with it C and C++: `zig cc`, `zig c++`
    Deno 2.9.8       plus the Node and Bun the base image ships
    pnpm 12.16.1     beside npm
    Playwright 1.65.1 with headless Chromium

`zig cc -target wasm32-freestanding -nostdlib -Wl,--no-entry` is the shortest
way from C to a WebAssembly module a browser instantiates with no glue code; the
`wasm32-wasi` target produces one that runs under a WASI shim. C++ takes the
same flags, with `-fno-exceptions`.

Commands run as root, so `apt-get install -y <package>`, `cargo`, `pip`, `npm`
and `go get` all work. Files and installed tools are restored when the sandbox
wakes.
