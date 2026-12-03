const fs = require('fs');
const path = require('path');

const OUTPUT_FILE = 'strudel.json';
const BASE_URL = 'https://raw.githubusercontent.com/pusteblumecool/samples/main/';
const AUDIO_EXTENSIONS = new Set(['.wav', '.mp3', '.ogg', '.flac', '.m4a', '.aiff']);
// Zeichen, die in GitHub Raw-URLs zu Problemen führen (für NEUE Dateien)
const UNSAFE_URL_CHARS = /[#?%]/;

// --- SCHRITT 1: Bestehende Datenbank sicher laden ---
let existingOutput = { "_base": BASE_URL };

if (fs.existsSync(OUTPUT_FILE)) {
  const rawContent = fs.readFileSync(OUTPUT_FILE, 'utf8').trim();
  if (rawContent.length > 0) {
    try {
      existingOutput = JSON.parse(rawContent);
    } catch (err) {
      console.error('KRITISCHER FEHLER: strudel.json ist korrupt und kann nicht geparst werden!');
      console.error(err.message);
      process.exit(1); // Abbruch, um Datenverlust zu verhindern!
    }
  }
}

// --- SCHRITT 2: Bestehende Struktur & Index-Set aufbauen ---
const categories = {};
const knownPaths = new Set();

Object.keys(existingOutput).forEach((key) => {
  if (key === '_base') return;
  const val = existingOutput[key];
  const list = Array.isArray(val) ? [...val] : [val];
  categories[key] = list;
  list.forEach((p) => knownPaths.add(p));
});

// --- SCHRITT 3: Festplatte rekursiv scannen ---
function scanDirectory(dirPath, foundFiles = []) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue; // .git, .github, .DS_Store ignorieren

    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      scanDirectory(fullPath, foundFiles);
    } else if (entry.isFile()) {
      const normalizedPath = fullPath.split(path.sep).join('/');
      foundFiles.push(normalizedPath);
    }
  }
  return foundFiles;
}

const diskFiles = scanDirectory('./');
const diskFileSet = new Set(diskFiles);

// --- SCHRITT 4: Neue Dateien prüfen und hinten anhängen ---
let addedCount = 0;
let rejectedFiles = [];

for (const relativePath of diskFiles) {
  // Bereits bekannt? -> Überspringen, Index bleibt unberührt!
  if (knownPaths.has(relativePath)) continue;

  const parts = relativePath.split('/');
  // Dateien im Root-Verzeichnis (wie generate.js, README.md, strudel.json) ignorieren
  if (parts.length < 2) continue;

  const category = parts[0];
  const fileName = parts[parts.length - 1];
  const ext = path.extname(fileName).toLowerCase();

  // Gatekeeper 1: Nur Audio-Dateien
  if (!AUDIO_EXTENSIONS.has(ext)) continue;

  // Gatekeeper 2: Datei darf nicht leer sein (0 Bytes)
  const stats = fs.statSync(relativePath);
  if (stats.size === 0) {
    rejectedFiles.push({ file: relativePath, reason: 'Datei ist leer (0 Bytes)' });
    continue;
  }

  // Gatekeeper 3: URL-sichere Dateinamen für neue Uploads erzwingen
  if (UNSAFE_URL_CHARS.test(relativePath)) {
    rejectedFiles.push({
      file: relativePath,
      reason: 'Enthält #, ? oder % (bricht GitHub Raw-URLs in Strudel! Bitte umbenennen)'
    });
    continue;
  }

  // Alle Checks bestanden -> Hinten anfügen!
  if (!categories[category]) {
    categories[category] = [];
  }
  categories[category].push(relativePath);
  knownPaths.add(relativePath);

  const assignedIndex = categories[category].length - 1;
  console.log(`✅ [NEU] ${category}:${assignedIndex} -> ${relativePath}`);
  addedCount++;
}

// --- SCHRITT 5: Integritäts-Check auf gelöschte Dateien (ohne Indizes zu zerstören) ---
let missingCount = 0;
knownPaths.forEach((registeredPath) => {
  if (!diskFileSet.has(registeredPath)) {
    console.warn(`⚠️  [WARNUNG] Datei fehlt auf Festplatte, bleibt aber für Index-Stabilität im JSON: ${registeredPath}`);
    missingCount++;
  }
});

// --- SCHRITT 6: Sicher schreiben (Atomic Write via Temp-Datei) ---
const finalOutput = { "_base": BASE_URL };
Object.keys(categories).forEach((cat) => {
  if (categories[cat].length === 1) {
    finalOutput[cat] = categories[cat][0];
  } else if (categories[cat].length > 1) {
    finalOutput[cat] = categories[cat];
  }
});

const tempFile = `${OUTPUT_FILE}.tmp`;
fs.writeFileSync(tempFile, JSON.stringify(finalOutput, null, 2) + '\n', 'utf8');
fs.renameSync(tempFile, OUTPUT_FILE);

console.log('-----------------------------------------');
console.log(`Zusammenfassung: ${addedCount} hinzugefügt | ${missingCount} fehlend (geschützt) | ${rejectedFiles.length} abgelehnt`);

if (rejectedFiles.length > 0) {
  console.error('\n❌ ABGELEHNTE DATEIEN (bitte beheben):');
  rejectedFiles.forEach((r) => console.error(`   - ${r.file}: ${r.reason}`));
  process.exit(1); // Lässt GitHub Action rot werden, damit du sofort Bescheid weißt!
}
