# juicer-builds

This repository builds Juicer, a coding assistant that runs on your own computer, for several systems.
The builds run on GitHub's machines. Only the build steps are here: the Juicer source is private.

Every file made here has **PREVIEW** in its name. It has been checked on a GitHub machine with a small
model, but not yet tried on a real device of that kind.

## Systems

| Name | For | Needs at least |
|---|---|---|
| `linux-x64` | Linux, Intel or AMD processor | glibc 2.35 (Ubuntu 22.04 or newer) |
| `linux-arm64` | Linux, ARM processor | Ubuntu 24.04 or newer |
| `macos-arm64` | Mac with Apple processor (M1 and later) | macOS 13.3 |
| `macos-x64` | Mac with Intel processor | macOS 13.3 |
| `windows-x64` | Windows, 64-bit | Windows 10 |

The Windows file is an installer (`Juicer-<version>-windows-x64-PREVIEW.exe`). It is not signed, so Windows may
warn before running it. The check runs on the folder the installer is made from, not on the installer itself.

## Start a run

Open **Actions**, choose **Juicer builds**, then **Run workflow**. Runs are only started by hand.

| Input | Meaning | Default |
|---|---|---|
| `source_ref` | Branch or tag of the Juicer source | `other-systems` |
| `engine_ref` | Tag of the public [engine source](https://github.com/aiddevgen-dev/aidevgen-engine) for the memory tool | `v1.2.7` |
| `builds` | `all`, or system names separated by spaces, for example `linux-x64 macos-arm64` | `all` |
| `mac_machine` | GitHub machine for the Apple-processor build (`macos-26` or `macos-15`) | `macos-26` |
| `publish` | Put the files on a pre-release of this repository | off |

A new run for the same `source_ref` cancels an older one that is still going.

## Where the files appear

- **On the run's page**, under Artifacts, as `juicer-<system>`: the package and its checksum file.
  They are kept for 7 days. The page also has a table with the result for each system.
  This repository is public, so other people signed in to GitHub can download these files.
- **With `publish` ticked**, also on the pre-release `juicer-<version>-preview`, after every chosen
  Linux and Mac build has passed; the Windows file is included when its build passed too. Each package is there
  under two names: with the version, and without it (`Juicer-<system>-PREVIEW.tar.gz`, for Windows `.exe`).
  `SHA256SUMS.txt` lists the checksums.
  The address of a file includes the release name, so it changes when the version changes.

## The one secret

The runs need the repository secret `JUICER_SOURCE_TOKEN`. It is used only to download the Juicer source.

Use a fine-grained personal access token that:

- can reach **only** the one source repository, `aiddevgen-dev/juicer`;
- has **Contents: Read-only** permission, and nothing more (GitHub adds read access to metadata itself).

Add it under **Settings → Secrets and variables → Actions**.

## The memory tool by hand

Each package carries a small program that estimates memory use. It is compiled from the public engine
source, and can be built without the secret. From a copy of that source:

```sh
# Linux and macOS
sh tools/build-fit-tool.sh build linux-x64 path/to/engine out
sh tools/build-fit-tool.sh check out
```

```powershell
# Windows
.\tools\build-fit-tool.ps1 build path\to\engine out
.\tools\build-fit-tool.ps1 check out
```
