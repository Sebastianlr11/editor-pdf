#!/bin/zsh -l
cd "$(dirname "$0")"
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if ! command -v node >/dev/null; then echo "Falta el programa Node.js, que hace funcionar el editor. Pídele a Claude que lo instale."; read -k1; exit 1; fi
if [ ! -f dist/index.html ]; then echo "Preparando el editor por primera vez…"; npm run build || { read -k1; exit 1; }; fi
node servidor/servir.mjs
