# Evaluaciones declarativas por skill (`skills/<skill>/evals/evals.json`)

Complementan la regresión con modelo de esta carpeta (`scripts/eval-skills.js`, que compara la versión anterior y la actual de una skill
sobre tareas reales). Estas miden dos cosas que aquella no:

1. **Descubribilidad**: ¿el agente carga la skill cuando debe y NO la carga cuando no? (`should_load`, y `decoy_skill` para el caso en que
   otra skill es la correcta).
2. **Contenido**: lo que la respuesta debe afirmar y lo que nunca debe afirmar (`assertions`), redactado para que un revisor o un juez
   automático pueda marcarlo cumplido o no.

```json
{
  "skill_name": "backend-seguridad",
  "evals": [
    {
      "id": "seguridad-001-endpoint-nuevo",
      "prompt": "Agrega un endpoint que borre un usuario.",
      "should_load": true,
      "expected_output": "Una frase: qué debe hacer la respuesta.",
      "assertions": ["Exige @PreAuthorize con el permiso del recurso", "No deja el endpoint solo con authenticated()"],
      "decoy_skill": null
    }
  ]
}
```

`tests/test_skill_evals.py` valida el formato (ids únicos, `skill_name` igual al directorio, al menos 2 casos positivos y 1 señuelo,
`decoy_skill` existente). El archivo no ejecuta nada por sí mismo: lo consumen `scripts/eval-skills.js` o el juez que cada equipo elija.
Un caso nuevo nace de un fallo real (la skill no se cargó, o se cargó y el agente hizo lo contrario) y se escribe antes de arreglar la skill.
