// Compiles core/ (Rust) to src/engine/core.wasm. Only needed after changing the Rust code, the result is kept in the project.
import { execSync } from 'node:child_process'; import fs from 'node:fs'
execSync('cargo build --release', { cwd: 'core', stdio: 'inherit' })
fs.copyFileSync('core/target/wasm32-unknown-unknown/release/core_px.wasm', 'src/engine/core.wasm')
console.log('core.wasm', fs.statSync('src/engine/core.wasm').size, 'bytes')
