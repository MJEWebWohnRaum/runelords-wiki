# Rise of the Runelords — Wiki

## 👉 Zum Wiki: https://mjewebwohnraum.github.io/runelords-wiki/

Hier im Repo liegen nur die Rohdateien. Lesen bitte über den Link oben — nur dort funktionieren die Verlinkungen.

---

### Für Marcel: Aktualisieren

Quelle der Wahrheit ist der Obsidian-Vault (`2-areas/rpg/runelords/`). `content/` wird **nicht von Hand bearbeitet**, sondern komplett neu erzeugt:

```
node scripts/publish.mjs
git add -A && git commit -m "Wiki aktualisiert" && git push
```

Das Skript übernimmt nur `Sessions/`, `PCs/`, `NPCs/`, `Places/` und `Knowledge/` — niemals `Spoilers/`. Es baut die Startseite neu, setzt lesbare Seitentitel und Linktexte entfernt interne Arbeitshinweise sowie die Abschnitte „Öffentlich bekannt“ (Ortswissen aus dem Abenteuerbuch) und kopiert eingebettete Bilder mit. Findet es Begriffe wie „Spielleiterbuch“ oder „Spoilers/“, bricht es ab, ohne etwas zu schreiben.

Nach dem Push baut die GitHub Action die Seite in etwa einer Minute neu (Quartz → GitHub Pages).
