"""Prépare les deux modèles du lecteur de photos (src/lib/ocr/*.onnx).

Origine : PP-OCRv6 small (PaddleOCR, licence Apache 2.0), tels que livrés par le
paquet Python rapidocr 3.10.1. Deux allègements, 31 Mo ramenés à 11 Mo :
- le lecteur ne garde que les chiffres, les lettres latines et la ponctuation
  utiles, au lieu de 18 710 caractères (l'ordre est celui de CHARS, engine.ts) ;
- les poids sont stockés en 16 bits et reconvertis en 32 bits au chargement.

    pip install rapidocr==3.10.1 onnx onnxruntime
    python scripts/prepare-ocr-models.py
"""
from pathlib import Path

import numpy as np
import onnx
import rapidocr
from onnx import TensorProto, helper, numpy_helper

SOURCE = Path(rapidocr.__file__).parent / 'models'
TARGET = Path(__file__).parent.parent / 'src/lib/ocr'
KEEP = set('0123456789.,:-/€$%&()+*# £éèàçôÉÈ') | {chr(c) for c in [*range(65, 91), *range(97, 123)]}


def keep_useful_characters(model):
    chars = next(p for p in model.metadata_props if p.key == 'character').value.split('\n')
    outputs = ['', *chars, ' ']  # la sortie 0 veut dire « rien », la dernière est l'espace
    kept = [i for i, c in enumerate(outputs) if i == 0 or c in KEEP]
    for weights in model.graph.initializer:
        if len(outputs) in weights.dims:
            values = numpy_helper.to_array(weights)
            values = np.take(values, kept, axis=list(weights.dims).index(len(outputs)))
            weights.CopyFrom(numpy_helper.from_array(values, weights.name))
    model.graph.output[0].type.tensor_type.shape.dim[-1].dim_value = len(kept)
    del model.graph.value_info[:]
    del model.metadata_props[:]
    return ''.join(outputs[i] for i in kept)


def store_weights_as_float16(model):
    casts = []
    for weights in model.graph.initializer:
        values = numpy_helper.to_array(weights)
        if weights.data_type != TensorProto.FLOAT or values.size < 64:
            continue
        name = weights.name
        weights.CopyFrom(numpy_helper.from_array(values.astype(np.float16), f'{name}_h'))
        casts.append(helper.make_node('Cast', [f'{name}_h'], [name], to=TensorProto.FLOAT))
    nodes = list(model.graph.node)
    del model.graph.node[:]
    model.graph.node.extend(casts + nodes)


for source, target in [('PP-OCRv6_det_small', 'pump-det'), ('PP-OCRv6_rec_small', 'pump-rec')]:
    model = onnx.load(SOURCE / f'{source}.onnx')
    if target == 'pump-rec':
        print('CHARS (engine.ts) :', keep_useful_characters(model))
    store_weights_as_float16(model)
    onnx.checker.check_model(model)
    onnx.save(model, TARGET / f'{target}.onnx')
    print(target, (TARGET / f'{target}.onnx').stat().st_size, 'octets')
