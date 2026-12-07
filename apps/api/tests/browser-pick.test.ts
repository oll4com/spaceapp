import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { pickElementScript, renderPick, type PickedElement } from "../src/browser-pick.js";

// Design Mode (goal e803 gap #4): a click in the pane browser gives the element's selector, HTML and styles, never a typed value.
describe("browser Design Mode pick", () => {
  const dom = new JSDOM(`<title>Shop</title><main><ul><li>One</li><li><button class="buy">Buy <b id="x">now</b></button></li></ul>
    <form id="login"><input name="user" value="ada"><input type="password" name="pass" value="hunter22"><input type="hidden" name="csrf" value="tok123abc">
    <textarea>draft secret</textarea></form></main>`, { url: "https://shop.example/cart", runScripts: "outside-only" });
  const at = (el: Element) => {
    (dom.window.document as { elementFromPoint?: unknown }).elementFromPoint = () => el;
    return dom.window.eval(pickElementScript(1, 2)) as PickedElement;
  };
  const doc = dom.window.document;

  it("names the element by a unique selector: an id, or a nth-of-type path up to where it is unique", () => {
    expect(at(doc.getElementById("x")!).selector).toBe("#x");
    const button = at(doc.querySelector("button")!);
    expect(button).toMatchObject({ host: "shop.example", path: "/cart", title: "Shop", tag: "button", text: "Buy now" });
    expect(button.selector).toBe("button");
    expect(doc.querySelectorAll(at(doc.querySelectorAll("li")[1]!).selector)).toHaveLength(1);
    expect(doc.querySelector(at(doc.querySelectorAll("li")[1]!).selector)).toBe(doc.querySelectorAll("li")[1]);
  });

  it("drops typed and hidden values from the HTML, and a field's text", () => {
    const form = at(doc.getElementById("login")!);
    expect(form.selector).toBe("#login");
    for (const secret of ["ada", "hunter22", "tok123abc", "draft secret"]) expect(form.html).not.toContain(secret);
    expect(form.html).toContain('name="pass"');
    expect(at(doc.querySelector("textarea")!).text).toBe("");
  });

  it("renders one message and says when the HTML was cut", () => {
    const text = renderPick({ host: "shop.example", path: "/cart", title: "Shop", selector: "#x", tag: "b", html: "<b>now</b>", htmlChars: 9000,
      styles: { color: "red" }, box: { x: 1, y: 2, width: 3, height: 4 }, text: "now" });
    expect(text).toContain("Selector: #x");
    expect(text).toContain("color: red");
    expect(text).toContain("first 10 of 9000 characters");
    expect(dom.window.eval(pickElementScript(1, 2).replace("document.elementFromPoint(1, 2)", "null"))).toEqual({ none: true });
  });
});
