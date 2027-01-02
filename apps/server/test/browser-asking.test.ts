import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { liveTests } from "./fixtures/browser.js";

const live = liveTests();
const said = 'document.querySelector("#said").textContent';

live("before a form goes to a site the person sees what goes, and nothing goes without their yes", async ({ tools, site, dir }) => {
  const now = async () => (await tools.run("act", { action: "run", value: said })).text;
  await tools.run("open", { url: `${site}/quote` });
  // The page itself would not let it go: no question.
  await tools.run("act", { action: "click", target: 'button "Get a quote"' });
  await tools.run("act", { action: "fill", target: 'searchbox "Search"', value: "bumper" });
  await tools.run("act", { action: "click", target: 'button "Go"' });
  assert.equal(tools.asked.length, 0, "a search is not something sent");

  await tools.run("open", { url: `${site}/quote` });
  await tools.run("act", { action: "fill", target: "#name_", value: "Alex Morgan" });
  await tools.run("act", { action: "fill", target: "#pass", value: "hunter2" });
  await tools.run("act", { action: "click", target: "#garage" });
  await writeFile(join(dir, "scratch.png"), "picture");
  tools.answers.push("send");
  await tools.run("act", { action: "upload", target: "#photos", value: "scratch.png" });
  assert.equal(tools.asked[0]!.title, "Give this file to Rapid Repairs?");

  tools.answers.push("no");
  const refused = await tools.run("act", { action: "click", target: 'button "Get a quote"' });
  assert.match(refused.text, /chose not to send this to shop\.localhost/);
  assert.match(await now(), /Nothing sent/);
  const { title, data } = tools.asked[1]!;
  assert.equal(title, "Send this to Rapid Repairs?");
  const picture = (data.fields!.at(-1) as { files: { picture: string }[] }).files[0]!.picture;
  assert.deepEqual(data.fields, [
    { name: "Name", value: "Alex Morgan" },
    { name: "Car", value: "Mazda" },
    { name: "Garage", value: "Yes" },
    { name: "Password", value: "••••••••" },
    { name: "Photos", files: [{ name: "scratch.png", picture }] },
  ]);
  assert.ok(existsSync(join(tools.view()!.files!, picture)), "a picture is shown as one");

  tools.answers.push("send");
  const sent = await tools.run("act", { action: "press", target: "#name_", value: "Enter" });
  assert.match(await now(), /Got Alex Morgan/);
  assert.equal((sent.details!.sent as { fields: unknown[] }).fields.length, 5, "what went is kept with the step");
});

live("a site the person always sends to is not asked about, until they take it back", async ({ tools, site }) => {
  const asked = tools.asked.length;
  await tools.run("open", { url: `${site}/quote` });
  await tools.run("act", { action: "fill", target: "#message", value: "Hello" });
  await tools.run("act", { action: "click", target: 'button "Clear"' });
  assert.equal(tools.asked.length, asked, "a button that does not say it sends is only a button");
  tools.answers.push("always");
  const post = () => tools.run("act", { action: "click", target: 'button "Post"' });
  await post();
  assert.deepEqual(tools.allowed, ["shop.localhost."]);
  assert.equal(((await post()).details!.sent as { always: boolean }).always, true);
  assert.equal(tools.asked.length, asked + 1);
  await tools.view()!.calls!.askAgain!("shop.localhost.");
  await post();
  assert.equal(tools.asked.length, asked + 2);
});

live("a page on this machine never asks", async ({ tools, origin }) => {
  const asked = tools.asked.length;
  await tools.run("open", { url: `${origin}/quote` });
  await tools.run("act", { action: "fill", target: "#message", value: "Hello" });
  await tools.run("act", { action: "click", target: 'button "Post"' });
  assert.equal(tools.asked.length, asked);
});

live("a page handed to the person is theirs: they type into its fields, and no picture of it is kept", async ({ tools, site }) => {
  await tools.run("open", { url: `${site}/quote` });
  const steps = () => tools.view()!.props!.steps.length;
  const before = steps();
  tools.answers.push(async () => {
    const line = tools.line();
    const [name, password] = [await tools.middle("#name_"), await tools.middle("[type=password]")];
    assert.equal((await line.tap(name)).field?.type, "text");
    line.say({ on: "write", text: "Alex" });
    line.say({ on: "write", text: "Alex M" });
    const { field } = await line.tap(password);
    assert.deepEqual([field?.type, field?.value], ["password", ""]);
    line.say({ on: "write", text: "hunter2" });
    await setTimeout(500);
    line.closed();
    assert.equal(steps(), before);
    return "done";
  });
  const { text } = await tools.run("hand_over", { doing: "Sign in to Rapid Repairs" });
  assert.deepEqual(tools.asked.at(-1)!.data, { browser: "hands", site: "shop.localhost." });
  assert.match(text, /The person says it is done[^]*password they left in a field was cleared[^]*Alex M/);
  assert.doesNotMatch(text, /hunter2|the person: /);
});

live("a page handed over comes back by itself once they are through, or when they write instead", async ({ tools, site }) => {
  const never = () => new Promise<string>(() => {});
  await tools.run("open", { url: `${site}/login` });
  let through = false;
  tools.answers.push(async () => {
    const line = tools.line();
    await line.tap(await tools.middle("#next"));
    await setTimeout(2_500);
    assert.equal(through, false, "a password is still asked for");
    await line.tap(await tools.middle("#next"));
    return never();
  });
  const { text } = await tools.run("hand_over", { doing: "Sign in" }).finally(() => (through = true));
  assert.match(text, /^The person is through it[^]*Welcome back/);

  await tools.run("open", { url: `${site}/login` });
  tools.answers.push(async () => (void tools.hear("input"), never()));
  assert.match((await tools.run("hand_over", { doing: "Sign in" })).text, /^The person wrote to you instead/);
});

live("a password on the page is not told to the agent, whoever typed it", async ({ tools, site }) => {
  await tools.run("open", { url: `${site}/quote` });
  const filled = await tools.run("act", { action: "fill", target: "#pass", value: "hunter2" });
  const { text } = await tools.run("look", {});
  for (const told of [filled.text, text]) {
    assert.match(told, /textbox "Password"[^\n]*: ••••••••/);
    assert.doesNotMatch(told, /hunter2/);
  }
  const pointed = (await tools.view()!.calls!.point!(await tools.middle("#pass"))) as { words: string };
  assert.doesNotMatch(pointed.words, /hunter2/);
});
