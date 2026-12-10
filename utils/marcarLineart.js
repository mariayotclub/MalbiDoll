import { JSDOM } from "jsdom";
import { marcarContornos } from "../public/scripts/paletasItem.js";

export function marcarLineart(svg) {
    if (typeof svg !== "string" || !svg.trim()) {
        throw new Error("SVG inválido.");
    }

    const janela = new JSDOM("").window;
    const parser = new janela.DOMParser();

    const documento = parser.parseFromString(
        svg,
        "image/svg+xml"
    );

    if (documento.querySelector("parsererror")) {
        throw new Error("SVG malformado.");
    }

    marcarContornos(documento.documentElement);

    return new janela.XMLSerializer().serializeToString(
        documento.documentElement
    );
}