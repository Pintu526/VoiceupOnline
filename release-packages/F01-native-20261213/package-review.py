"""Package external certification artifacts; never write application source or .git."""
import hashlib, json, pathlib, subprocess, zipfile

root = pathlib.Path(__file__).resolve().parent
archive = root.parent / 'F01-NATIVE-CERTIFICATION-20261213-CHECKPOINT.zip'
sha = lambda data: hashlib.sha256(data).hexdigest()
tools = ['README.md', 'f01-native.mjs', 'f01-native.test.mjs', 'preflight-readonly.sql',
         'contracts-readonly.sql', 'safety-readonly.sql', 'refresh-readonly.ps1',
         'resource-status.py', 'prepare-evidence.mjs', 'package-review.py']
patch = root / 'certification-tools.patch'
chunks = []
for name in tools:
    text = (root / name).read_text(encoding='utf-8-sig').replace('\r\n', '\n')
    assert text.endswith('\n'), name
    lines = text.splitlines(keepends=True)
    chunks.append(f'diff --git a/{name} b/{name}\nnew file mode 100644\n--- /dev/null\n+++ b/{name}\n@@ -0,0 +1,{len(lines)} @@\n')
    chunks.extend('+' + line for line in lines)
patch.write_text(''.join(chunks), encoding='utf-8', newline='\n')

# Throwaway artifact-only patch scratch. No checkout, branch, repository or source workspace.
scratch = root / '.patch-verification'
scratch.mkdir(exist_ok=True)
assert not list(scratch.iterdir()), 'Patch scratch is not empty; preserve and investigate'
def apply(*flags):
    result = subprocess.run(['git','apply','--unsafe-paths',*flags,str(patch)], cwd=scratch, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError('Artifact-only patch verification failed: ' + result.stderr)
apply('--check')
apply()
for name in tools:
    assert (scratch/name).read_text(encoding='utf-8') == (root/name).read_text(encoding='utf-8-sig').replace('\r\n','\n')
apply('--reverse','--check')
apply('--reverse')
assert not list(scratch.iterdir()), 'Reverse patch left files'
(root/'PATCH-VERIFICATION.json').write_text(json.dumps({'scope':'external certification tools only; no application patch applied', 'forwardCheck':'PASS','forwardContent':'PASS','reverseCheck':'PASS','reverseReturnedScratchToEmpty':'PASS'},indent=2)+'\n',encoding='utf-8')

files = sorted(p for p in root.rglob('*') if p.is_file() and '.patch-verification' not in p.parts and p.name != 'SHA256-MANIFEST.json')
manifest = {p.relative_to(root).as_posix():sha(p.read_bytes()) for p in files}
(root/'SHA256-MANIFEST.json').write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf-8')
files.append(root/'SHA256-MANIFEST.json')
with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
    for p in files:
        z.write(p,p.relative_to(root).as_posix())
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    for name,digest in manifest.items():
        assert sha(z.read(name)) == digest, name
receipt={'archive':str(archive),'sha256':sha(archive.read_bytes()),'manifestFilesVerified':len(manifest),'zipEntries':len(files),'patchForwardReverse':'PASS','nativeCertification':'NOT RUN'}
(root.parent/'F01-NATIVE-CERTIFICATION-20261213-DELIVERY.json').write_text(json.dumps(receipt,indent=2)+'\n',encoding='utf-8')
print(json.dumps(receipt))
