# Stadtform Basis

- Die Basis enthält wiederverwendbare Technik und fiktive Beispiele. Ortsdaten, örtliche Ausnahmen und Bedienoberflächen gehören ins Stadtprojekt oder in die Anwendung.
- Für neue Objekte und Geodaten den [Modellierleitfaden](MODELLIEREN.md) verwenden. In Metern arbeiten, X nach Osten, Y nach oben, Z nach Süden. Quelle, Datenstand und Schätzungen beim Modell festhalten.
- Bei Formatänderungen [Schema](stadtform-v1.schema.json), [Export](stadtform/stadtformat.py) und [Leser](js/stadtformat.js) gemeinsam prüfen. Ortsabhängige Gehregeln über die bestehende Schnittstelle übergeben.
- [Offline-Tests](README.md#tests) ausführen. Änderungen an Darstellung oder Gehen zusätzlich mit den betroffenen Modellen und Hin- und Rückwegen im Stadtprojekt vergleichen.
