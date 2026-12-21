#!/usr/bin/env python3
"""QA emulator only. Never clicks ad creatives or grants consent."""
import pathlib, re, subprocess, sys, time
from xml.etree import ElementTree as ET

PKG = "com.implanta.toquecerto.qa"
OUT = pathlib.Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)

def adb(*args, timeout=20):
    return subprocess.check_output(["adb", "-e", *args], timeout=timeout)

def screenshot(name):
    raw = adb("exec-out", "screencap", "-p")
    assert raw.startswith(b"\x89PNG")
    (OUT / (name + ".png")).write_bytes(raw)

def tree():
    adb("shell", "uiautomator", "dump", "/sdcard/toque-qa-window.xml", timeout=18)
    root = ET.fromstring(adb("exec-out", "cat", "/sdcard/toque-qa-window.xml"))
    return list(root.iter("node"))

def attrs(node):
    return [node.get("text", "").strip(), node.get("content-desc", "").strip()]

def search(nodes, match):
    return next((node for node in nodes if node.get("package")==PKG and
                 any(value and match(value) for value in attrs(node))), None)

def tap(node):
    assert node is not None and node.get("package")==PKG
    rect = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
    assert rect
    x,y,x2,y2 = map(int, rect.groups())
    assert x < x2 and y < y2
    adb("shell","input","tap",str((x+x2)//2),str((y+y2)//2))

def wait_item(match, seconds):
    until=time.monotonic()+seconds
    while time.monotonic()<until:
        try:
            node=search(tree(),match)
            if node is not None: return node
        except (subprocess.SubprocessError, ET.ParseError):
            pass
        time.sleep(1)
    return None

def start():
    adb("shell","am","force-stop",PKG)
    out=adb("shell","am","start","-W","-a","android.intent.action.MAIN",
            "-c","android.intent.category.LAUNCHER","-p",PKG).decode()
    assert "Status: ok" in out and (PKG + "/") in out, out

def record(lines):
    (OUT/"result.md").write_text("\n".join(lines)+"\n")

def exact(expected):
    return lambda s: s == expected

def main():
    lines=["# Toque Certo v4 — emulador Android","IDs de teste; não é teste físico nem liberação para loja."]
    record(lines)
    try:
        adb("shell","pm","clear",PKG)
        start()
        if not wait_item(lambda s:s.startswith("BÔNUS DIÁRIO"),45):
            raise RuntimeError("INCONCLUSIVO: menu inacessível ou tela UMP não resolvida; não alterei consentimento.")
        screenshot("01-menu")
        lines.append("PASS: instalação limpa abriu o menu.")
        record(lines)
        # Scroll only after verifying Start. No click into an ad. 432x936 px at 216 dpi => 320 dp.
        for _ in range(2):
            adb("shell","input","swipe","218","765","218","349","450")
        if not wait_item(exact("PUBLICIDADE · TESTE"),45):
            raise RuntimeError("INCONCLUSIVO: não observei callback onAdLoaded do banner (consentimento/no-fill/rede possíveis).")
        screenshot("02-banner-demo")
        lines.append("PASS: callback nativo de carga do banner demo apareceu no rodapé. Veja a captura; isso não mede impressão paga.")
        record(lines)
        for _ in range(2):
            adb("shell","input","swipe","218","349","218","765","450")
        opt=wait_item(lambda s:"PEGAR EM DOBRO" in s,20)
        if opt is None:
            raise RuntimeError("INCONCLUSIVO: botão explícito do premiado não encontrado.")
        tap(opt)
        screenshot("03-optin")
        # Only an accessible, explicit SDK dismiss control, never a creative or an arbitrary screen point.
        until=time.monotonic()+65
        credited=None
        while time.monotonic()<until:
            try:
                nodes=tree()
            except (subprocess.SubprocessError, ET.ParseError):
                continue
            if search(nodes,lambda s:s.startswith("+40 MOEDAS · SEQUÊNCIA 1")) is not None:
                credited=True
                break
            if search(nodes,lambda s:"SEU BÔNUS AINDA ESTÁ DISPONÍVEL" in s) is not None:
                raise RuntimeError("INCONCLUSIVO: vídeo não concluiu; bônus simples preservado.")
            complete=search(nodes,lambda s:s.lower().strip(" .!") in ("reward granted","reward earned","recompensa ganha","recompensa concedida"))
            close=search(nodes,lambda s:s.lower() in ("close ad","fechar anúncio"))
            if complete is not None and close is not None:
                tap(close)
            time.sleep(1)
        if not credited:
            raise RuntimeError("INCONCLUSIVO: criativo ou fechamento seguro não acessível, ou ausência de callback demonstrável.")
        screenshot("04-bonus")
        lines.append("PASS: após toque explícito, bônus de primeiro dia de 40 (20×2) observado; na fonte fixada só ocorre com evento nativo válido.")
        start()
        if wait_item(lambda s:"🪙 40" in s,30) is None:
            raise RuntimeError("INCONCLUSIVO: saldo 40 não comprovado após reinício.")
        if search(tree(),lambda s:"PEGAR EM DOBRO" in s) is not None:
            raise RuntimeError("FALHA: opção de crédito do primeiro dia reapareceu.")
        screenshot("05-saldo-reaberto")
        lines.append("PASS: saldo permaneceu 40 e opção de bônus do dia sumiu. Duplicatas do callback continuam cobertas por testes de lógica, não injetadas neste smoke.")
        record(lines)
    except Exception as e:
        lines.append(str(e))
        record(lines)
        raise
if __name__ == "__main__":
    main()
