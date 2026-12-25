# Home Manager module: the helper behind the popup's "Add this site". Import it and set
#   programs.glass-mode-helper.enable = true;
# then restart the browser once and press "Connect the helper" in Glass Mode's settings.
# What it does: copies the relay + its manifest into ~/.mozilla/native-messaging-hosts (copies: a sandboxed browser can't
# follow links into the store), lets the listed Flatpak browsers read that one folder, and has systemd start the helper when
# the browser connects. Styles and reports: ~/.local/share/glass-mode. Turn off: enable = false.
{ config, lib, pkgs, ... }:

let
  cfg = config.programs.glass-mode-helper;
  hosts = ".mozilla/native-messaging-hosts";
in
{
  options.programs.glass-mode-helper = {
    enable = lib.mkEnableOption "the Glass Mode helper (adds sites from the popup)";
    package = lib.mkOption { type = lib.types.package; default = pkgs.callPackage ./package.nix { }; defaultText = "./package.nix"; description = "Helper to run."; };
    flatpakBrowsers = lib.mkOption { type = lib.types.listOf lib.types.str; default = [ "app.zen_browser.zen" ]; description = "Flatpak browsers that may read ~/${hosts}."; };
    browser = lib.mkOption { type = lib.types.enum [ "zen" "firefox" ]; default = "zen"; description = "Headless browser that tests new styles: Zen's Flatpak, or Firefox from nixpkgs."; };
    port = lib.mkOption { type = lib.types.port; default = 9449; description = "Local port for driving the headless browser."; };
    agent = lib.mkOption { type = lib.types.nullOr lib.types.str; default = null; description = "Command that edits the style, prompt as last argument. null = Claude Code, Read and Edit only, no settings, no MCP servers."; };
    path = lib.mkOption { type = lib.types.listOf lib.types.str; default = [ "/etc/profiles/per-user/%u/bin" "%h/.nix-profile/bin" "/run/current-system/sw/bin" ]; description = "Where the agent command is looked up."; };
  };

  config = lib.mkIf cfg.enable {
    home.packages = [ cfg.package ];

    systemd.user.sockets.glass-mode-helper = {
      Unit.Description = "Glass Mode helper: wakes when the browser connects";
      Socket = { ListenStream = "%h/${hosts}/glass-mode/helper.sock"; SocketMode = "0600"; DirectoryMode = "0700"; };
      Install.WantedBy = [ "sockets.target" ];
    };
    systemd.user.services.glass-mode-helper = {
      Unit = { Description = "Glass Mode helper: builds and tests site styles"; Requires = [ "glass-mode-helper.socket" ]; After = [ "glass-mode-helper.socket" ]; };
      Service = {
        ExecStart = "${lib.getExe cfg.package} serve";
        Environment = [ "GLASSLAB_PORT=${toString cfg.port}" "GLASSLAB_BROWSER=${cfg.browser}" "PATH=${lib.concatStringsSep ":" cfg.path}" ]
          ++ lib.optional (cfg.browser == "firefox") "GLASSLAB_FIREFOX=${lib.getExe pkgs.firefox}"
          ++ lib.optional (cfg.agent != null) (lib.escapeShellArg "GLASSLAB_AGENT=${cfg.agent}");
        Nice = 15;
        CPUWeight = 20;
        IOSchedulingClass = "idle";
        TimeoutStopSec = 30;
      };
    };

    home.activation.glassModeHelper = lib.hm.dag.entryBetween [ "reloadSystemd" ] [ "writeBoundary" ] (''
      run ${lib.getExe cfg.package} install
    '' + lib.concatMapStrings (app: ''
      if ${pkgs.flatpak}/bin/flatpak info ${lib.escapeShellArg app} >/dev/null 2>&1; then
        run ${pkgs.flatpak}/bin/flatpak override --user --filesystem='~/${hosts}:ro' ${lib.escapeShellArg app}
      fi
    '') cfg.flatpakBrowsers);
  };
}
