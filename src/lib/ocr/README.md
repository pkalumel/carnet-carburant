# Lecteur de photos

Lit les litres (ou kWh) et le prix sur une photo de pompe, de borne ou de ticket,
entièrement sur le téléphone. Rien n'est envoyé à un service extérieur.

- `pump-det.onnx`, `pump-rec.onnx` : PP-OCRv6 small de [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR),
  © PaddlePaddle, licence [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0).
  Fichiers modifiés : allégés par `scripts/prepare-ocr-models.py`.
- `engine.ts` et `boxes.ts` : trouver les lignes de texte, puis les lire. Logique pure.
- `interpret.ts` : du texte aux chiffres de la saisie, contrôlés par le calcul.
- `worker.ts` : téléchargement (une seule fois) et exécution avec onnxruntime-web (MIT).
