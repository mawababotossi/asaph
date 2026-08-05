"""Le relais lui-même : ce qui traverse d'une socket à l'autre.

Les sockets sont des doublures. Ce n'est pas un pis-aller : `TestClient` fait
tourner chaque session WebSocket dans sa propre boucle d'évènements, et
transmettre entre deux boucles interbloque le test — la poignée de main réelle
est éprouvée dans `tests/integration/test_remote_ws.py`, ce fichier-ci éprouve
le trajet.

Ce que ces tests protègent tient en trois phrases. Une commande arrive au poste
ou revient dite refusée, jamais rien entre les deux. Une télécommande qui
débarque au milieu du culte voit tout de suite où l'on en est. Et un poste
fantôme ne condamne jamais la place du vrai.
"""

from __future__ import annotations

import asyncio
import json
import re
from collections import deque
from pathlib import Path

import pytest
from starlette.websockets import WebSocketDisconnect

from asaph.routes import remote

pytestmark = pytest.mark.unit

CODE = "1234"


class SocketFactice:
    """Une WebSocket qu'on remplit à l'avance et qu'on relit après coup."""

    def __init__(self, *entrants: dict | str) -> None:
        self.entrants: deque[str] = deque(
            e if isinstance(e, str) else json.dumps(e) for e in entrants
        )
        self.envoyes: list[dict] = []
        self.fermeture: tuple[int, str] | None = None
        self.acceptee = False

    async def accept(self) -> None:
        self.acceptee = True

    async def send_text(self, texte: str) -> None:
        if self.fermeture is not None:
            raise RuntimeError("socket fermée")
        self.envoyes.append(json.loads(texte))

    async def receive_text(self) -> str:
        if not self.entrants:
            # Ce que fait un téléphone qu'on range dans sa poche.
            raise WebSocketDisconnect(1000)
        return self.entrants.popleft()

    async def close(self, code: int = 1000, reason: str = "") -> None:
        self.fermeture = (code, reason)

    def messages(self, type_: str) -> list[dict]:
        return [m for m in self.envoyes if m.get("type") == type_]


@pytest.fixture(autouse=True)
def salon_neuf(monkeypatch):
    appairage = remote.Appairage()
    monkeypatch.setattr(appairage, "_code", CODE, raising=False)
    monkeypatch.setattr(remote, "_appairage", appairage)
    monkeypatch.setattr(remote, "_salon", remote.Salon())
    monkeypatch.setattr(remote, "DELAI_ECHEC_SECONDES", 0)
    return appairage


async def _telecommande(*entrants: dict | str) -> SocketFactice:
    """Fait vivre une télécommande le temps de ses messages, puis la range."""
    ws = SocketFactice(*entrants)
    await remote.relais(ws, role=remote.ROLE_TELECOMMANDE, code=CODE)
    return ws


# ---------------------------------------------------------------------------
# Appairage
# ---------------------------------------------------------------------------

class TestAppairage:
    def test_le_code_fait_quatre_chiffres(self) -> None:
        for _ in range(50):
            code = remote.Appairage().code
            assert len(code) == 4 and code.isdigit()

    def test_renouveler_remet_le_compteur_dechecs_a_zero(self) -> None:
        appairage = remote.Appairage()
        appairage.echecs = 7

        appairage.renouveler()

        assert appairage.echecs == 0

    def test_un_code_absent_nest_jamais_valide(self) -> None:
        assert remote.Appairage().valide("") is False


# ---------------------------------------------------------------------------
# Du téléphone vers le poste
# ---------------------------------------------------------------------------

class TestCommandes:
    async def test_une_commande_arrive_au_poste(self) -> None:
        poste = SocketFactice()
        await remote.salon().prendre_la_main(poste)

        await _telecommande({"type": "commande", "id": "c1", "action": "section_suivante"})

        assert poste.messages("commande") == [
            {"v": remote.PROTOCOLE, "type": "commande", "id": "c1",
             "action": "section_suivante"}
        ]

    @pytest.mark.parametrize("action", sorted(remote.ACTIONS))
    async def test_tout_le_vocabulaire_traverse(self, action: str) -> None:
        poste = SocketFactice()
        await remote.salon().prendre_la_main(poste)

        await _telecommande({"type": "commande", "id": "x", "action": action})

        assert poste.messages("commande")[0]["action"] == action

    async def test_une_action_inconnue_ne_traverse_pas(self) -> None:
        poste = SocketFactice()
        await remote.salon().prendre_la_main(poste)

        tel = await _telecommande(
            {"type": "commande", "id": "c1", "action": "supprimer_la_bibliotheque"}
        )

        assert poste.messages("commande") == []
        assert tel.messages("refus")[0]["raison"] == "Action inconnue"

    async def test_sans_poste_la_commande_revient_refusee(self) -> None:
        # Le silence ferait croire à une pédale morte, et on appuierait plus fort.
        tel = await _telecommande({"type": "commande", "id": "c1", "action": "boucle"})

        refus = tel.messages("refus")[0]
        assert refus["id"] == "c1"
        assert "absent" in refus["raison"]

    async def test_un_poste_parti_sans_prevenir_donne_un_refus(self) -> None:
        class SocketMorte(SocketFactice):
            async def send_text(self, texte: str) -> None:
                raise RuntimeError("connexion perdue")

        await remote.salon().prendre_la_main(SocketMorte())

        tel = await _telecommande({"type": "commande", "id": "c1", "action": "pad"})

        assert tel.messages("refus")[0]["id"] == "c1"

    async def test_un_message_dun_autre_type_est_ignore_sans_bruit(self) -> None:
        poste = SocketFactice()
        await remote.salon().prendre_la_main(poste)

        tel = await _telecommande(
            {"type": "etat", "chant": "tentative d'usurpation"},
            "pas du json du tout",
            {"type": "commande", "id": "c2", "action": "lecture"},
        )

        assert poste.messages("etat") == []
        assert [m["id"] for m in poste.messages("commande")] == ["c2"]
        assert tel.messages("refus") == []


# ---------------------------------------------------------------------------
# Du poste vers les téléphones
# ---------------------------------------------------------------------------

class TestEtat:
    async def test_letat_est_diffuse_a_toutes_les_telecommandes(self) -> None:
        salon = remote.salon()
        une, deux = SocketFactice(), SocketFactice()
        salon.accueillir(une)
        salon.accueillir(deux)
        poste = SocketFactice({"type": "etat", "chant": "10 000 Reasons", "lecture": True})

        with pytest.raises(WebSocketDisconnect):
            await remote._boucle_poste(poste)

        for tel in (une, deux):
            assert tel.messages("etat") == [
                {"v": remote.PROTOCOLE, "type": "etat",
                 "chant": "10 000 Reasons", "lecture": True}
            ]

    async def test_laccuse_de_reception_revient_au_telephone(self) -> None:
        # C'est lui qui rend la latence mesurable sur le terrain : le tour
        # complet téléphone → serveur → poste → serveur → téléphone.
        tel = SocketFactice()
        remote.salon().accueillir(tel)
        poste = SocketFactice({"type": "accuse", "id": "c7"})

        with pytest.raises(WebSocketDisconnect):
            await remote._boucle_poste(poste)

        assert tel.messages("accuse") == [
            {"v": remote.PROTOCOLE, "type": "accuse", "id": "c7"}
        ]

    async def test_une_telecommande_qui_arrive_en_retard_voit_letat(self) -> None:
        remote.salon().dernier_etat = {"chant": "Amazing Grace", "section": "Refrain"}

        tel = await _telecommande()

        assert tel.messages("etat")[0]["chant"] == "Amazing Grace"

    async def test_une_telecommande_sourde_nempeche_pas_les_autres(self) -> None:
        class SocketSourde(SocketFactice):
            async def send_text(self, texte: str) -> None:
                raise RuntimeError("partie sans prévenir")

        salon = remote.salon()
        sourde, vivante = SocketSourde(), SocketFactice()
        salon.accueillir(sourde)
        salon.accueillir(vivante)
        poste = SocketFactice({"type": "etat", "chant": "Cantique"})

        with pytest.raises(WebSocketDisconnect):
            await remote._boucle_poste(poste)

        assert vivante.messages("etat")[0]["chant"] == "Cantique"
        assert sourde not in salon.telecommandes


# ---------------------------------------------------------------------------
# Présence du poste
# ---------------------------------------------------------------------------

class TestPresence:
    async def test_larrivee_et_le_depart_sont_annonces(self) -> None:
        salon = remote.salon()
        tel = SocketFactice()
        salon.accueillir(tel)
        poste = SocketFactice()

        await salon.prendre_la_main(poste)
        await salon.rendre_la_main(poste)

        assert [m["present"] for m in tel.messages("poste")] == [True, False]

    async def test_un_nouveau_poste_evince_le_precedent(self) -> None:
        # Sans cette éviction, une socket fantôme — onglet fermé sans que le
        # serveur l'ait su — condamnerait la télécommande pour de bon.
        salon = remote.salon()
        ancien, nouveau = SocketFactice(), SocketFactice()

        await salon.prendre_la_main(ancien)
        await salon.prendre_la_main(nouveau)

        assert ancien.fermeture == (remote.CODE_POSTE_REMPLACE,
                                    "Un autre poste a pris la main")
        assert salon.hote is nouveau

    async def test_le_depart_dun_poste_deja_remplace_ne_touche_a_rien(self) -> None:
        salon = remote.salon()
        ancien, nouveau = SocketFactice(), SocketFactice()
        await salon.prendre_la_main(ancien)
        await salon.prendre_la_main(nouveau)

        await salon.rendre_la_main(ancien)

        assert salon.hote is nouveau

    async def test_letat_est_oublie_quand_le_poste_sen_va(self) -> None:
        # Servir la dernière photo d'un poste éteint ferait croire à une lecture
        # en cours sur une machine arrêtée.
        salon = remote.salon()
        poste = SocketFactice()
        await salon.prendre_la_main(poste)
        salon.dernier_etat = {"chant": "Cantique"}

        await salon.rendre_la_main(poste)

        assert salon.dernier_etat is None


# ---------------------------------------------------------------------------
# Refus
# ---------------------------------------------------------------------------

class TestVocabulairePartage:
    """Les deux bouts du fil doivent nommer les gestes pareil.

    Le serveur refuse ce qui n'est pas dans sa liste ; le front n'envoie que ce
    qui est dans la sienne. Si les deux divergent, le symptôme est un bouton qui
    ne fait rien — sans erreur, sans trace, et découvert un dimanche.
    """

    SOURCE = (
        Path(__file__).resolve().parents[2] / "asaph" / "web" / "src" / "audio" /
        "telecommande.ts"
    )

    def test_le_front_declare_les_memes_actions(self) -> None:
        code = self.SOURCE.read_text(encoding="utf-8")
        bloc = re.search(
            r"export const ACTIONS: readonly ActionTelecommande\[\] = \[(.*?)\]",
            code,
            re.DOTALL,
        )
        assert bloc is not None, f"liste ACTIONS introuvable dans {self.SOURCE}"

        actions = set(re.findall(r"'([a-z_]+)'", bloc.group(1)))

        assert actions == set(remote.ACTIONS)
    async def test_un_mauvais_code_ferme_avec_sa_raison(self) -> None:
        ws = SocketFactice()

        await remote.relais(ws, role=remote.ROLE_TELECOMMANDE, code="0000")

        assert ws.acceptee is True
        assert ws.fermeture == (remote.CODE_APPAIRAGE_REFUSE, "Code d'appairage invalide")
        assert ws.envoyes == []

    async def test_le_delai_freine_la_recherche_du_code(self, monkeypatch) -> None:
        # Dix mille combinaisons à une demi-seconde font plus d'une heure : c'est
        # tout ce qu'on demande à ce garde-fou.
        attentes: list[float] = []

        async def dormir(secondes: float) -> None:
            attentes.append(secondes)

        monkeypatch.setattr(remote, "DELAI_ECHEC_SECONDES", 0.5)
        monkeypatch.setattr(asyncio, "sleep", dormir)

        await remote.relais(SocketFactice(), role=remote.ROLE_TELECOMMANDE, code="0000")

        assert attentes == [0.5]

    async def test_un_role_inconnu_ferme_le_fil(self) -> None:
        ws = SocketFactice()

        await remote.relais(ws, role="espion", code=CODE)

        assert ws.fermeture == (remote.CODE_ROLE_INCONNU, "Rôle inconnu")

    async def test_fermer_une_socket_deja_partie_ne_leve_pas(self) -> None:
        class SocketDisparue(SocketFactice):
            async def close(self, code: int = 1000, reason: str = "") -> None:
                raise RuntimeError("déjà fermée")

        await remote._fermer(SocketDisparue(), 4000, "peu importe")
