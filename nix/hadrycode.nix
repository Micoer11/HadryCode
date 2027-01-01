{
  lib,
  stdenvNoCC,
  callPackage,
  bun,
  nodejs,
  sysctl,
  makeBinaryWrapper,
  models-dev,
  ripgrep,
  wayland,
  installShellFiles,
  versionCheckHook,
  writableTmpDirAsHomeHook,
  node_modules ? callPackage ./node_modules.nix { },
}:
stdenvNoCC.mkDerivation (finalAttrs: {
  pname = "hadrycode";
  inherit (node_modules) version src;
  inherit node_modules;

  nativeBuildInputs = [
    bun
    nodejs # for patchShebangs node_modules
    installShellFiles
    makeBinaryWrapper
    models-dev
    writableTmpDirAsHomeHook
  ];

  postPatch = ''
    # NOTE: Relax Bun version check to be a warning instead of an error
    substituteInPlace packages/script/src/index.ts \
      --replace-fail 'throw new Error(`This script requires bun@''${expectedBunVersionRange}' \
                     'console.warn(`Warning: This script requires bun@''${expectedBunVersionRange}'
  '';

  configurePhase = ''
    runHook preConfigure

    cp -R ${finalAttrs.node_modules}/. .
    patchShebangs node_modules
    patchShebangs packages/*/node_modules

    runHook postConfigure
  '';

  env.MODELS_DEV_API_JSON = "${models-dev}/dist/_api.json";
  env.HADRYCODE_DISABLE_MODELS_FETCH = true;
  env.HADRYCODE_VERSION = finalAttrs.version;
  env.HADRYCODE_CHANNEL = "prod";
  env.NODE_OPTIONS = "--max-old-space-size=4096";

  buildPhase = ''
    runHook preBuild

    cd ./packages/cli
    bun --bun ./script/build.ts --single --skip-install

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    install -Dm755 dist/cli-*/bin/hadrycode $out/bin/hadrycode

    # OpenTUI dlopens Wayland for clipboard images.
    wrapProgram $out/bin/hadrycode \
      --prefix PATH : ${
        lib.makeBinPath (
          [
            ripgrep
          ]
          # bun runs sysctl to detect if running on rosetta2
          ++ lib.optional stdenvNoCC.hostPlatform.isDarwin sysctl
        )
      } ${lib.optionalString stdenvNoCC.hostPlatform.isLinux ''
        --prefix LD_LIBRARY_PATH : ${lib.makeLibraryPath [ wayland ]}
      ''}

    ln -s hadrycode $out/bin/hadrycode2
    # Legacy launcher names stay as compatibility shims.
    ln -s hadrycode $out/bin/hadrycode
    ln -s hadrycode $out/bin/hadrycode2

    runHook postInstall
  '';

  postInstall = lib.optionalString (stdenvNoCC.buildPlatform.canExecute stdenvNoCC.hostPlatform) ''
    # v2 dropped the `completion` subcommand; --completions is the global flag.
    # --completions also accepts sh, which emits the same script as bash.
    # staged to files, substitute below rejects anything that is not a regular file
    $out/bin/hadrycode --completions bash > hadrycode.bash
    $out/bin/hadrycode --completions zsh > _hadrycode
    $out/bin/hadrycode --completions fish > hadrycode.fish

    installShellCompletion --cmd hadrycode \
      --bash hadrycode.bash \
      --fish hadrycode.fish \
      --zsh _hadrycode

    # HADRYCODE_CLI_NAME is a build-time define, so the hadrycode2 copies are
    # renamed rather than regenerated. --replace-fail is a global literal
    # substitution, so any lowercase hadrycode that later appears in a
    # description or help text ships as hadrycode2 in the hadrycode2 copy.
    substitute hadrycode.bash hadrycode2.bash --replace-fail hadrycode hadrycode2
    substitute _hadrycode _hadrycode2 --replace-fail hadrycode hadrycode2
    substitute hadrycode.fish hadrycode2.fish --replace-fail hadrycode hadrycode2

    installShellCompletion --cmd hadrycode2 \
      --bash hadrycode2.bash \
      --fish hadrycode2.fish \
      --zsh _hadrycode2
  '';

  nativeInstallCheckInputs = [
    versionCheckHook
    writableTmpDirAsHomeHook
  ];
  doInstallCheck = true;
  versionCheckKeepEnvironment = [ "HOME" "HADRYCODE_DISABLE_MODELS_FETCH" ];
  versionCheckProgramArg = "--version";

  passthru = {
    env = finalAttrs.env;
  };

  meta = {
    description = "The open source AI coding agent";
    homepage = "https://hadrycode.ai";
    license = lib.licenses.mit;
    mainProgram = "hadrycode";
    inherit (node_modules.meta) platforms;
  };
})
