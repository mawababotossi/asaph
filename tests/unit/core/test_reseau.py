"""Où Asaph se croit joignable.

Deux fonctions, et une seule question derrière : peut-on afficher un QR code
qui mènera quelque part ? Le cas intéressant n'est pas celui qui marche, c'est
celui où la réponse est non — machine hors ligne, ou serveur lié à la seule
boucle locale. Ce sont les deux pannes d'appairage qu'on veut nommer avant que
l'utilisateur ne les découvre en scannant.
"""

from __future__ import annotations

import socket

import pytest

from asaph.core import reseau

pytestmark = pytest.mark.unit


class TestAdresseLan:
    def test_renvoie_une_adresse_ipv4_utilisable(self, monkeypatch) -> None:
        class SocketFactice:
            def connect(self, cible): ...
            def getsockname(self): return ("192.168.1.42", 51000)
            def close(self): ...

        monkeypatch.setattr(socket, "socket", lambda *a, **k: SocketFactice())
        assert reseau.adresse_lan() == "192.168.1.42"

    def test_une_machine_hors_ligne_na_pas_dadresse(self, monkeypatch) -> None:
        class SocketMuette:
            def connect(self, cible): raise OSError("réseau injoignable")
            def getsockname(self): raise AssertionError("ne devrait pas être appelé")
            def close(self): ...

        monkeypatch.setattr(socket, "socket", lambda *a, **k: SocketMuette())
        assert reseau.adresse_lan() is None

    def test_la_boucle_locale_ne_compte_pas_comme_une_adresse(self, monkeypatch) -> None:
        # Une machine sans route par défaut : la socket répond, mais ce qu'elle
        # répond ne sert à personne d'autre qu'elle-même.
        class SocketRepliee:
            def connect(self, cible): ...
            def getsockname(self): return ("127.0.0.1", 51000)
            def close(self): ...

        monkeypatch.setattr(socket, "socket", lambda *a, **k: SocketRepliee())
        assert reseau.adresse_lan() is None

    def test_la_socket_est_toujours_refermee(self, monkeypatch) -> None:
        fermetures: list[bool] = []

        class SocketSurveillee:
            def connect(self, cible): raise OSError("boum")
            def getsockname(self): return ("10.0.0.1", 1)
            def close(self): fermetures.append(True)

        monkeypatch.setattr(socket, "socket", lambda *a, **k: SocketSurveillee())
        reseau.adresse_lan()
        assert fermetures == [True]


class TestEcouteLeReseau:
    @pytest.mark.parametrize("host", ["0.0.0.0", "::", ""])
    def test_les_adresses_dediees_a_tout_le_monde(self, host: str) -> None:
        assert reseau.ecoute_le_reseau(host) is True

    @pytest.mark.parametrize("host", ["127.0.0.1", "localhost", "192.168.1.42"])
    def test_une_adresse_precise_ferme_la_porte_aux_autres(self, host: str) -> None:
        assert reseau.ecoute_le_reseau(host) is False


class TestUrlLan:
    def test_compose_ladresse_complete(self, monkeypatch) -> None:
        monkeypatch.setattr(reseau, "adresse_lan", lambda: "192.168.1.42")
        assert reseau.url_lan(8000) == "http://192.168.1.42:8000"

    def test_sans_adresse_il_ny_a_pas_durl(self, monkeypatch) -> None:
        monkeypatch.setattr(reseau, "adresse_lan", lambda: None)
        assert reseau.url_lan(8000) is None
