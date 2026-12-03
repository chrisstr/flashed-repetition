# Flashed Repetition

Karteikarten mit Spaced Repetition für Obsidian, geplant mit **FSRS** (ts-fsrs, FSRS-7).

- **Karten sind Callouts.** Keine Sonderzeichen-Syntax, keine `<!--SR:…-->`-Kommentare im Text.
- **Lernstand liegt in `data.json`** des Plugins. Notizen werden beim Lernen nie verändert.
- **Ordner und Notizen sind automatisch Decks.** Es gibt nichts zu konfigurieren.
- **Lernen in einem eigenen Tab**, komplett per Tastatur bedienbar.

## Karten schreiben

```md
> [!card]- Hauptstadt von Frankreich?
> Paris
```

Die Überschrift ist die Frage, der Inhalt die Antwort (Markdown, Bilder, Links, Formeln …).
Mit `-` ist die Antwort im Lesemodus eingeklappt.

Für längere Fragen lässt du die Überschrift leer und trennst mit `---`:

```md
> [!card]-
> Erkläre den Unterschied zwischen
> Stabilität und Schwierigkeit in FSRS.
> ---
> Stabilität: Tage bis zur 90-%-Erinnerung. Schwierigkeit: wie schwer die Stabilität wächst.
```

### Rückwärts abfragen

Mit `|reverse` wird die Karte zusätzlich andersherum abgefragt (erst Antwort, dann Frage):

```md
> [!card|reverse]- Hund
> dog
```

Beide Richtungen haben einen eigenen Lernstand. Umschalten geht mit dem Befehl
**„Karte rückwärts abfragen ein/aus“** oder per Rechtsklick, wenn der Cursor in einer Karte steht.

### Schnell erstellen

Befehl **„Karteikarte einfügen / Auswahl umwandeln“** (auch im Rechtsklick-Menü). Am besten ein Tastenkürzel vergeben.

| Auswahl | Ergebnis |
| --- | --- |
| nichts | leere Karte, Cursor in der Frage |
| `Hund :: dog` (eine oder mehrere Zeilen) | eine Karte pro Zeile |
| `Hund ::: dog` | wie oben, aber auch rückwärts |
| mehrere Zeilen | erste Zeile = Frage, Rest = Antwort |

Aufzählungszeichen und `#` vor der Frage werden entfernt.

## Lernen

Ribbon-Symbol, Statusleiste oder Befehle *Lernübersicht öffnen*, *Alle fälligen Karten lernen*,
*Karten dieser Notiz lernen*, *Karten dieses Ordners lernen*.

| Taste | Aktion |
| --- | --- |
| Leertaste / Enter | Antwort zeigen, danach „Gut“ |
| 1 2 3 4 | Nochmal · Schwer · Gut · Leicht |
| Z | Rückgängig |
| E | Karte in der Notiz öffnen |
| Esc | zurück zur Übersicht |

Der Lerntag beginnt um 4:00 Uhr.

Die Lernübersicht zeigt alle Ordner und Notizen mit Karten als Baum, jeweils mit fälligen, neuen und
allen Karten. Mit dem Schalter rechts nimmst du einen Ordner (samt allem darin) oder eine einzelne Notiz
aus dem Lernen heraus; der Lernstand bleibt erhalten. Neue Ordner und Notizen sind eingeschaltet.

## Statistik

Befehl **„Lernstatistik öffnen“** oder der Link „Statistik“ in der Lernübersicht:

- Kennzahlen: heute gelernt, Tage in Folge (mit Rekord), Trefferquote der letzten 30 Tage, gelernte und gefestigte Karten
- Heatmap der letzten 12 Monate (Antworten pro Tag)
- Liniendiagramm über 30 Tage, 90 Tage oder 1 Jahr: gelernt, richtig (Schwer/Gut/Leicht), falsch (Nochmal); auch als Tabelle

Gezählt wird ab dieser Version, frühere Wiederholungen sind nicht enthalten.

## Wie Karten wiedererkannt werden

Die ID einer Karte ergibt sich aus ihrer Frage. Verschieben, Umbenennen und Kopieren in andere Notizen
behält den Lernstand. Änderst du die Frage, wird der Lernstand übernommen, solange die Antwort gleich bleibt.
Lernstände gelöschter Karten werden nach 30 Tagen entfernt.

## Entwicklung

```bash
npm install
npm run dev     # baut main.js bei jeder Änderung neu
npm run build   # Typecheck + Production-Build
npm test        # Tests (Node ≥ 23, ohne Build)
npm run deploy  # bauen und als echte Dateien in den Vault kopieren (synct so aufs Handy)
```

Zum Ausprobieren `main.js`, `manifest.json` und `styles.css` nach
`<Vault>/.obsidian/plugins/flashed-repetition/` kopieren (oder den Ordner dorthin symlinken).
