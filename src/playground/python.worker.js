// Loaded as text into a disposable worker on an opaque origin.
self.onmessage = async ({data: {assets, code, filename, helpers, testPath, recorder}, ports}) => {
  self.onmessage = null;
  const send = ports[0].postMessage.bind(ports[0]);
  // Require evidence of CSP enforcement in this worker before accepting code.
  const blocked = new Promise(resolve => {
    self.addEventListener('securitypolicyviolation', event => {
      if (event.isTrusted && event.effectiveDirective === 'connect-src' &&
          event.disposition === 'enforce') resolve(true);
    });
    setTimeout(() => resolve(false), 2000);
  });
  const probe = URL.createObjectURL(new Blob(['local check']));
  const fetched = await fetch(probe).then(() => true, () => false);
  URL.revokeObjectURL(probe);
  if (self.origin !== 'null' || fetched || !(await blocked)) {
    send({state: 'Browser isolation unavailable'});
    return;
  }
  const moduleFrom = bytes => import(/* @vite-ignore */ URL.createObjectURL(
    new Blob([bytes], {type: 'text/javascript'})));
  let output = '';
  const write = text => {
    const remaining = 65536 - output.length;
    if (remaining > 0) output += text.slice(0, remaining);
  };
  let python;
  try {
    // Pyodide expects URLs. Supply bytes in memory, keeping connect-src closed.
    const base = 'https://runtime.invalid/';
    self.fetch = async url => {
      if (String(url) === base + 'pyodide.asm.wasm')
        return new Response(assets.wasm, {headers: {'Content-Type': 'application/wasm'}});
      if (String(url) === base + 'python_stdlib.zip') return new Response(assets.stdlib);
      throw new Error('Network disabled');
    };
    const { loadPyodide } = await moduleFrom(assets.loader);
    python = await loadPyodide({
      indexURL: base, packageBaseUrl: base,
      createPyodideModule: (await moduleFrom(assets.asm)).default,
      lockFileContents: new TextDecoder().decode(assets.lock),
      stdin: () => null,
    });
    const decoder = new TextDecoder();
    const stream = {
      write(bytes) {
        if (output.length < 65536) write(decoder.decode(bytes, {stream: true}));
        return bytes.length;
      },
    };
    python.setStdout(stream);
    python.setStderr(stream);
    python.runPython("import sys; sys.stdout.reconfigure(write_through=True); sys.stderr.reconfigure(write_through=True)");
  } catch (error) {
    send({state: 'Python unavailable', output: String(error)});
    return;
  }
  send({state: 'Running'});
  let stopRecording;
  function recorded() {
    if (!recorder) return undefined;
    try {
      return stopRecording?.() ?? '';
    } catch {
      return '';
    } finally {
      stopRecording?.destroy();
    }
  }
  const root = helpers.some(file => file.fixture) ? '/workspace/script' : '/workspace';
  const script = root + '/' + filename;
  try {
    python.FS.mkdirTree(root);
    python.FS.chdir(root);
    python.FS.writeFile(script, code);
    for (const {path, bytes, fixture} of helpers) {
      const target = (fixture ? '/workspace' : root) + '/' + path;
      python.FS.mkdirTree(target.slice(0, target.lastIndexOf('/')));
      python.FS.writeFile(target, bytes);
    }
    python.globals.set('__file__', script);
    python.runPython("sys.path.insert(0, __file__.rsplit('/', 1)[0]); sys.argv = [__file__]");
    // unittest.main() and command-line programs commonly exit with status zero.
    // Check the actual exit code in Python rather than parsing the traceback.
    if (testPath && !helpers.some(file => !file.fixture && file.path === testPath && /^(?:test\w*|\w+_test)\.py$/.test(file.path))) {
      throw new Error('Select a test script from this folder.');
    }
    python.globals.set('_playground_source', testPath ? python.FS.readFile(root + '/' + testPath, {encoding: 'utf8'}) : code);
    if (testPath) {
      python.globals.set('__file__', root + '/' + testPath);
      python.runPython('sys.argv = [__file__]');
    }
    if (recorder) stopRecording = python.runPython(recorder);
    python.runPython(`
try:
    exec(compile(globals().pop('_playground_source'), __file__, 'exec', dont_inherit=True))
except SystemExit as exit_status:
    if exit_status.code is not None and exit_status.code != 0:
        raise
finally:
    for stream in (__import__('sys').stdout, __import__('sys').stderr):
        if stream is not None and not stream.closed:
            stream.flush()
`);
    send({state: 'Finished', output, trace: recorded()});
  } catch (error) {
    write(String(error));
    // Keep the message, source lines and stdout out of the proposed chat draft.
    const type = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(error?.type || '') ? error.type : 'a Python error';
    const frame = [...String(error).matchAll(/File "(\/workspace\/[^"]+)", line (\d{1,6})/g)].at(-1);
    const line = frame?.[1] === script ? frame[2] : null;
    send({state: 'Python error', output, trace: recorded(), summary: line ? `${type} on line ${line}` : type});
  }
};
