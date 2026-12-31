# juicer-builds

This repository builds Juicer, a coding assistant that runs on your own computer, for several systems.
The builds run on GitHub's machines. Only the build steps are here: the Juicer source is private.

Every file made here has **PREVIEW** in its name. It has been checked on a GitHub machine with a small
model, but not yet tried on a real device of that kind.

The check, on each system, before a file is kept:

- the package is unpacked and started the way a new user starts it;
- Juicer downloads the small model by itself and starts it;
- one chat question is asked and answered;
- the agent runs a command and writes, reads, changes and finds files in a project folder, and a command
  that tries to write outside that folder is stopped;
- everything is stopped again, and nothing may be left running.

## Download

The files are on the release page, with a link for each system:
[juicer-preview](https://github.com/aiddevgen-dev/juicer-builds/releases/tag/juicer-preview).

GitHub adds two "Source code" files to every release page by itself, and they cannot be taken off.
They hold only the build steps of this repository, not Juicer.

## The builds

| Name | For | In the package |
|---|---|---|
| `windows-x64` | Windows 10 or 11, 64-bit | installer with Juicer and the engine, with the engine's card libraries |
| `linux-x64` | Linux on Intel or AMD processors (glibc 2.35: Ubuntu 22.04 or newer) | install file (AppImage) with Juicer and the engine, with the engine's card libraries |
| `linux-arm64` | Linux on ARM processors (Ubuntu 24.04 or newer) | install file (AppImage) with Juicer and the engine |
| `macos-arm64` | Mac with an Apple processor (M1 and later), macOS 13.3 or newer, processor only | Juicer and the engine |
| `macos-x64` | Mac with an Intel processor, macOS 13.3 or newer, processor only | Juicer and the engine |

Every package holds Juicer and the engine together. Juicer 3.1.0 carries engine v1.2.7 on all five
systems. No package holds a model: Juicer downloads one at
the first start (about 21 to 34 GB, depending on the computer). In the Windows x64 and Linux x64 rows the engine is the released engine package of the
same version, with its card libraries; that is why these two files are about 1 GB and the others about
330 MB. No GitHub machine has a graphics card, so every check here ran on the processor.

The Windows file (`Juicer-<version>-windows-x64-PREVIEW.exe`) unpacks Juicer into a folder you choose; it does
not start Juicer by itself. After it has finished, open the new folder `Juicer-<version>` and double-click
`START.bat`. The file is not signed, so Windows may warn before running it. The check runs on the folder the
file is made from, not on the file itself.

The Linux file (`Juicer-<version>-<system>-PREVIEW.AppImage`) installs Juicer for the current user, adds an
entry to the app menu and starts Juicer. Like every downloaded program on Linux it must be allowed to run
first. On the build machine the file is run for real: it installs Juicer, every installed file is compared
with the checksum list of the package, the check runs on the installed Juicer started through the install
file, and the menu entry is used to start and stop it.

## Start a run

Open **Actions**, choose **Juicer builds**, then **Run workflow**. Runs are only started by hand.

| Input | Meaning | Default |
|---|---|---|
| `source_ref` | Branch or tag of the Juicer source | `other-systems` |
| `version` | Juicer version, used in the file names | `3.1.0` |
| `engine_ref` | Tag of the public [engine source](https://github.com/aiddevgen-dev/aidevgen-engine) for the memory tool | `v1.2.7` |
| `builds` | `all`, or system names separated by spaces, for example `linux-x64 macos-arm64` | `all` |
| `mac_machine` | GitHub machine for the Apple-processor build (`macos-15` or `macos-26`) | `macos-15` |
| `publish` | Put the files on the release `juicer-preview` of this repository | off |

A new run for the same `source_ref` and the same `builds` cancels an older one that is still going.
A run with `publish` ticked is never cancelled this way: a newer one waits until it has finished.
A system name that is not in the table above stops the run at once with an error.

GitHub often has no free machine for the Apple-processor build. That job is then cancelled after about
15 minutes without having started. Start a run for `macos-arm64` alone and try again later; the other
systems can be built and published without it.

## Where the files appear

- **On the run's page**, under Artifacts, as `juicer-<system>`: the package and its checksum file.
  They are kept for 7 days. The page also has a table with the result for each system.
  This repository is public, so other people signed in to GitHub can download these files.
- **With `publish` ticked**, also on the release `juicer-preview`, but only when every chosen system
  has passed. Each package is there under two names: with the version, and without it
  (`Juicer-<system>-PREVIEW.<ending>`; the ending is `.AppImage` for Linux, `.tar.gz` for Mac and `.exe` for Windows). The name without the version never changes,
  so a download link can stay the same from version to version:

  `https://github.com/aiddevgen-dev/juicer-builds/releases/download/juicer-preview/Juicer-<system>-PREVIEW.<ending>`

  A run for some systems only replaces the files of those systems and leaves the others as they are.
  An older version of a replaced file is removed. `SHA256SUMS.txt` always lists the checksum of every package.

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
