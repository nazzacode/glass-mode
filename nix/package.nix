# the add button's helper: glasslab (python), the shared styles and docs its style writer reads, and a build of the
# extension to test new styles in. bin/glass-mode-helper = `./glasslab helper …`
{ lib, buildNpmPackage, importNpmLock, python3, makeWrapper, procps, coreutils, flatpak, nodejs_22 }:

let
  python = python3.withPackages (p: [ p.websockets p.pillow p.numpy p.brotli ]);
  version = (lib.importJSON ../package.json).version;
in
buildNpmPackage {
  pname = "glass-mode-helper";
  inherit version;
  nodejs = nodejs_22;
  src = lib.fileset.toSource {
    root = ./..;
    fileset = lib.fileset.unions [
      ../package.json ../package-lock.json ../tsconfig.json ../vite.config.ts ../vite.content.config.ts ../web-ext-config.mjs
      ../manifest.json ../LICENSE ../src ../styles ../data ../assets ../docs/GLASS.md
      (lib.fileset.fileFilter (f: !(f.hasExt "pyc")) ../tools)
    ];
  };
  npmDeps = importNpmLock { npmRoot = ./..; };
  npmConfigHook = importNpmLock.npmConfigHook;
  npmFlags = [ "--ignore-scripts" ];
  nativeBuildInputs = [ makeWrapper ];
  env.NO_UPDATE_NOTIFIER = "1";
  installPhase = ''
    runHook preInstall
    d=$out/share/glass-mode
    mkdir -p $d/docs
    cp -r tools styles data $d/
    cp docs/GLASS.md $d/docs/
    cp builds/*.zip $d/extension.zip
    makeWrapper ${python}/bin/python3 $out/bin/glass-mode-helper \
      --add-flags "-m tools.glasslab helper" \
      --set PYTHONPATH $d --set PYTHONDONTWRITEBYTECODE 1 \
      --set-default GLASS_MODE_XPI $d/extension.zip \
      --suffix PATH : ${lib.makeBinPath [ procps coreutils flatpak ]}
    runHook postInstall
  '';
  meta = { license = lib.licenses.mit; platforms = lib.platforms.linux; mainProgram = "glass-mode-helper"; };
}
