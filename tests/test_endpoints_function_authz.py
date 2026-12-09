"""endpoints_function_authz (BFLA): verificar el objeto sin verificar la función no basta; sin configuración no se adivina."""
import json
import unittest

from tests.test_verifiers import tree
from verifiers.checks import CUMPLE, NO_CUMPLE, NO_EVALUADO, endpoints_function_authz

AUTHZ = json.dumps({"objeto": [r"verificarAcceso\w*", r"_check_\w+_access"],
                    "funcion": [r"(?i)require_?(admin|staff)\w*", r"hasRole|hasAuthority", r"nivel_acceso\s*[<>=]"]})

SPRING = """
@RestController
@RequestMapping("/api/v1")
public class PedidoController {
    @PostMapping("/cancelaciones")
    public ResponseEntity<Void> cancelar(@RequestBody Cancelacion c) {
        verificarAccesoPedido(c.pedidoId());
        return ok();
    }

    @PatchMapping("/devoluciones/{dev_id}")
    public ResponseEntity<Void> calificar(@PathVariable UUID dev_id) {
        verificarAccesoPedido(dev_id);
        return ok();
    }

    @PostMapping("/procesos/cancelaciones")
    public ResponseEntity<Void> cancelacionProceso(@RequestBody Cancelacion c) {
        requireAdminOrHigher();
        verificarAccesoPedido(c.pedidoId());
        return ok();
    }

    @PreAuthorize("hasRole('ADMIN')")
    @DeleteMapping("/facturas/{id}")
    public ResponseEntity<Void> borrar(@PathVariable UUID id) {
        verificarAccesoPedido(id);
        return ok();
    }

    @PostMapping("/avisos")
    public ResponseEntity<Void> aviso(@RequestBody Aviso a) {
        log.info("falta requireAdmin aquí");
        return ok();
    }
}
"""

FASTAPI = '''
from fastapi import APIRouter, Depends
router = APIRouter()

@router.post("/reembolsos")
async def reembolsar(body: dict, user=Depends(require_admin)):
    return {"ok": True}

@router.patch("/pedidos/{pid}")
async def editar(
    pid: str,
    user=Depends(get_current_user),
) -> dict:
    _check_pedido_access(user, pid)
    return {"ok": True}

@router.get("/pedidos/{pid}")
async def ver(pid: str):
    return {}

@router.post("/me/password")
async def cambiar_password(body: dict, user=Depends(get_current_user)):
    return {"ok": True}

@router.delete("/tiendas/{tid}")
async def borrar(tid: str, user=Depends(get_current_user)):
    if user.nivel_acceso > 2:
        raise HTTPException(403)
    return {}
'''


class TestEndpointsFunctionAuthz(unittest.TestCase):
    def test_without_configuration_it_is_not_evaluated(self):
        t, root = tree({"src/main/java/PedidoController.java": SPRING})
        with t:
            r = endpoints_function_authz(root)
        self.assertEqual(r.status, NO_EVALUADO)
        self.assertIn("authz.json", r.detail[0])

    def test_invalid_configuration_is_reported_not_ignored(self):
        t, root = tree({".agent/authz.json": '{"objeto": ["("], "funcion": ["x"]}', "app.py": FASTAPI})
        with t:
            r = endpoints_function_authz(root)
        self.assertEqual(r.status, NO_EVALUADO)
        self.assertIn("inválida", r.detail[0])

    def test_spring_object_check_without_function_check(self):
        t, root = tree({".agent/authz.json": AUTHZ, "src/main/java/PedidoController.java": SPRING})
        with t:
            r = endpoints_function_authz(root)
        self.assertEqual(r.status, NO_CUMPLE)
        joined = "\n".join(r.detail)
        self.assertIn("POST /api/v1/cancelaciones (spring) comprueba el objeto", joined)
        # the {extra_id} braces inside the annotation must not empty the method body
        self.assertIn("PATCH /api/v1/devoluciones/{dev_id} (spring) comprueba el objeto", joined)
        # a helper name inside a string literal is not a check
        self.assertIn("POST /api/v1/avisos (spring) no comprueba ni objeto ni función [SIN_CONTROL]", joined)
        self.assertNotIn("/procesos/cancelaciones", joined)      # requireAdminOrHigher() in the body
        self.assertNotIn("/facturas", joined)         # @PreAuthorize("hasRole('ADMIN')") on the method
        self.assertEqual(r.checked, 5)

    def test_fastapi_signature_body_and_exceptions(self):
        files = {".agent/authz.json": AUTHZ, "app/routes.py": FASTAPI,
                 ".agent/authz-exceptions.txt": "POST /me/password  # cada usuario cambia solo la suya\n"}
        t, root = tree(files)
        with t:
            r = endpoints_function_authz(root)
        self.assertEqual(r.status, NO_CUMPLE)
        self.assertEqual(len(r.detail), 1, r.detail)
        self.assertIn("PATCH /pedidos/{pid} (fastapi) comprueba el objeto pero no la función", r.detail[0])
        self.assertEqual(r.checked, 4)                    # the GET is not a mutation

    def test_all_controlled_complies(self):
        ok = FASTAPI.replace("_check_pedido_access(user, pid)", "_check_pedido_access(user, pid)\n    require_staff(user)")
        files = {".agent/authz.json": AUTHZ, "app/routes.py": ok,
                 ".agent/authz-exceptions.txt": "POST /me/password  # cada usuario cambia solo la suya\n"}
        t, root = tree(files)
        with t:
            r = endpoints_function_authz(root)
        self.assertEqual(r.status, CUMPLE, r.detail)


if __name__ == "__main__":
    unittest.main()
