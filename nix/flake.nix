{
  description = "Quits: dev shell";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs =
    { nixpkgs, ... }:
    let
      each = f: nixpkgs.lib.genAttrs [ "x86_64-linux" "aarch64-linux" "aarch64-darwin" ] (s: f nixpkgs.legacyPackages.${s});
    in
    {
      devShells = each (pkgs: {
        default = pkgs.mkShell {
          packages = [ pkgs.python313 pkgs.uv pkgs.ruff pkgs.nodejs_24 pkgs.just ];
          # Must match @playwright/test in frontend/package.json.
          env.PLAYWRIGHT_BROWSERS_PATH = pkgs.playwright-driver.browsers;
          env.UV_PYTHON = "${pkgs.python313}/bin/python3";
          # Python wheels (pillow-heif) expect these from the system. macOS has them.
          env.LD_LIBRARY_PATH = pkgs.lib.optionalString pkgs.stdenv.isLinux (
            pkgs.lib.makeLibraryPath [ pkgs.stdenv.cc.cc.lib pkgs.zlib ]
          );
        };
      });
    };
}
