# Windows release checklist

1. Confirm the owner has approved the tested changes. Review the diff for private files and check dependency licenses. Update both package versions, the English changelog and download links.
2. Follow the [build guide](build.md). Launch the packaged app in a clean test profile. Check Demo, language persistence, a saved drawing and an upgrade using a disposable copy.
3. Include the project LICENSE and NOTICE alongside the executable, plus applicable dependency licenses and notices. Preserve Electron's own license files. Link the exact corresponding source and build scripts for the shipped binary from the same download page. Verify a clean build from that source. Zip the complete application folder as TradingSketch-VERSION-Windows-x64.zip. Use Get-FileHash -Algorithm SHA256 on that ZIP. Record the digest beside the version in the README and release notes.
4. Use a registered signing key for the final commit and annotated tag. Run git verify-commit HEAD and git verify-tag vVERSION. Check that the tag resolves to the tested commit. Never replace an existing release tag.
5. After approval to push, check GitHub shows Verified for both signatures. Prepare a draft with the tested ZIP, SHA-256, English changes, upgrade steps and known limitations. Verify the draft before requesting publication approval.
6. Publish only after owner approval. Test both download links signed out, compare the downloaded digest and run Demo from the extracted archive.

[Signing tags](https://docs.github.com/en/authentication/managing-commit-signature-verification/signing-tags) · [Release links](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases)

## Writing release notes

Write in English. Lead with who should update and why. Include direct Windows and web links, separate lists of additions, fixes and removals, practical setup steps, platform limitations and the ZIP checksum. For sync changes, explain what moves between devices, when updates arrive, and how to handle offline work and conflicts.
