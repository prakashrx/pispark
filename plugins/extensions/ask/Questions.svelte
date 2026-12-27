<script lang="ts">
  import type { Host, Session } from "@pispark/extension";
  import { asMessage, inWords, said, settles, type Answer, type Question } from "./answers.js";

  /** One `ask` call: its open questions to answer, and the answered ones as a quiet record. */
  let {
    data,
    current,
    answers,
    session,
    host,
  }: {
    data: { status: string; args?: { questions?: Question[] }; result?: { details?: { card?: string } } };
    current?: string;
    answers: Record<string, Answer[]>;
    session: Session;
    host: Host;
  } = $props();

  const uid = $props.id();
  const questions = $derived(data.status === "done" ? (data.args?.questions ?? []) : []);
  const card = $derived(data.result?.details?.card ?? "");
  const sent = $derived(answers[card] ?? []);
  const live = $derived(!!card && current === card);
  const open = $derived(live && questions.some((_, index) => !said(sent[index])));

  // What is chosen but not sent stays on this device, so looking at another session loses nothing.
  let draft = $state<Record<number, Answer>>({});
  let place = "";
  let commenting = $state<Record<number, boolean>>({});
  let sending = $state(false);
  let problem = $state("");
  $effect(() => {
    try {
      // The card is known once the call is done: from then on its draft is kept, starting from what was.
      if (card && !place) {
        place = `ask:${card}`;
        draft = JSON.parse(localStorage.getItem(place) ?? "{}");
      }
      const now = JSON.stringify(draft);
      if (!place) return;
      if (now === "{}") localStorage.removeItem(place);
      else localStorage.setItem(place, now);
    } catch {
      // No storage: the draft lives as long as the card is shown.
    }
  });

  const NOTHING: Answer = { chosen: [], comment: "" };
  const at = (index: number): Answer => draft[index] ?? NOTHING;
  const ready = $derived(questions.some((_, index) => !said(sent[index]) && said(draft[index])));
  /** Open questions the person left alone and the agent has a pick for. */
  const picks = $derived(
    questions.flatMap((question, index) => (!said(sent[index]) && !said(draft[index]) && question.pick?.length ? [index] : [])),
  );

  function choose(index: number, label: string) {
    const { chosen, comment } = at(index);
    const without = chosen.filter((other) => other !== label);
    const next = without.length < chosen.length ? without : questions[index]!.many ? [...chosen, label] : [label];
    draft[index] = { chosen: next, comment };
  }
  const keep = (kept: object) => host.call("keep", { call: card, ...kept });
  const dismiss = () =>
    keep({ dismissed: true }).catch((error) => (problem = error instanceof Error ? error.message : "It could not be dismissed."));
  const comment = (index: number, text: string) => (draft[index] = { ...at(index), comment: text });

  async function send(withPicks = false) {
    if (sending || (!ready && !withPicks)) return;
    const now = questions.map((question, index): Answer => {
      if (said(sent[index])) return NOTHING;
      return withPicks && picks.includes(index) ? { chosen: [...question.pick!], comment: "" } : $state.snapshot(at(index));
    });
    const text = asMessage(now);
    sending = true;
    problem = "";
    try {
      if (!(await session.send(text))) await host.call("queue", text);
      await keep({ answers: now.map((answer, index) => (settles(questions[index]!, answer) ? answer : (sent[index] ?? NOTHING))) });
      draft = {};
      commenting = {};
    } catch (error) {
      problem = error instanceof Error ? error.message : "The answers could not be sent.";
    } finally {
      sending = false;
    }
  }
  function keydown(event: KeyboardEvent) {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    void send();
  }
  /** A comment box opened by hand takes the cursor. */
  const focus = (node: HTMLElement, asked?: boolean) => void (asked && node.focus());
</script>

{#if data.status === "error"}
  <!-- The agent hears what was wrong and asks again. -->
{:else if !questions.length}
  <p class="quiet">Writing questions…</p>
{:else}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <section class="card" class:open aria-label="Questions" onkeydown={keydown}>
    <ol>
      {#each questions as question, index (index)}
        {@const answer = sent[index]}
        <li>
          {#if questions.length > 1}<span class="number" aria-hidden="true">{index + 1}</span>{/if}
          <div class="body">
            <p class="question" class:asked={!live || said(answer)} id={`${uid}-${index}`}>{question.question}</p>
            {#if answer && said(answer)}
              <p class="answer">{inWords(answer)}</p>
            {:else if !live}
              <p class="quiet">Not answered</p>
            {:else}
              {#if question.options?.length}
                <div
                  class="options"
                  class:pictures={question.options.some((option) => option.image)}
                  role={question.many ? "group" : "radiogroup"}
                  aria-labelledby={`${uid}-${index}`}
                >
                  {#each question.options as option (option.label)}
                    {@const chosen = at(index).chosen.includes(option.label)}
                    <label class:chosen>
                      {#if option.image}<img src={host.file(option.image.replace(/^files\//, ""))} alt="" loading="lazy" />{/if}
                      <input
                        class="ui-check"
                        type={question.many ? "checkbox" : "radio"}
                        name={`${uid}-${index}`}
                        checked={chosen}
                        onchange={() => choose(index, option.label)}
                        onclick={() => !question.many && chosen && choose(index, option.label)}
                      />
                      <span class="option">
                        <span>
                          {option.label}{#if question.pick?.includes(option.label)}{" "}<span class="pick">my pick</span>{/if}
                        </span>
                        {#if option.detail}<span class="detail">{option.detail}</span>{/if}
                      </span>
                    </label>
                  {/each}
                </div>
              {/if}
              {#if !question.options?.length || commenting[index] || at(index).comment}
                <textarea
                  class="ui-input"
                  rows="1"
                  aria-label={question.options?.length ? `Comment on: ${question.question}` : question.question}
                  placeholder={question.options?.length ? "Comment, or ask something back" : "Your answer"}
                  value={at(index).comment}
                  oninput={(event) => comment(index, event.currentTarget.value)}
                  use:focus={commenting[index]}></textarea>
              {:else}
                <button type="button" class="quiet-action add" onclick={() => (commenting[index] = true)}>Add a comment</button>
              {/if}
            {/if}
          </div>
        </li>
      {/each}
    </ol>
    {#if open}
      <div class="actions">
        <button type="button" class="ui-button" data-variant="primary" disabled={!ready || sending} onclick={() => send()}>Send</button>
        {#if picks.length}
          <button type="button" class="ui-button" data-variant="link" disabled={sending} onclick={() => send(true)}>
            {ready ? "Send, with your picks for the rest" : picks.length > 1 ? "Go with your picks" : "Go with your pick"}
          </button>
        {/if}
        <button type="button" class="quiet-action dismiss" disabled={sending} onclick={dismiss}>Dismiss</button>
      </div>
    {/if}
    {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  </section>
{/if}

<style>
  .card {
    max-width: 40rem;
    margin: 1.25rem 0;
    font-size: var(--text-sm);
    line-height: 1.5;
  }
  ol {
    display: flex;
    flex-direction: column;
    gap: 2rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .card:not(.open) ol {
    gap: 0.75rem;
  }
  li {
    display: flex;
    gap: 0.75rem;
  }
  .number {
    flex: none;
    min-width: 0.75rem;
    color: var(--subtle-foreground);
    font-variant-numeric: tabular-nums;
  }
  .body {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  p {
    margin: 0;
  }
  .question {
    font-weight: 600;
    color: var(--foreground);
  }
  .question.asked {
    font-weight: 400;
    color: var(--muted-foreground);
  }
  .answer {
    color: var(--foreground);
    white-space: pre-line;
  }
  .options {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    margin-top: 0.75rem;
  }
  .options.pictures {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
    gap: 1rem;
  }
  label {
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: 0.625rem;
    cursor: pointer;
  }
  label:hover input {
    border-color: var(--interactive);
  }
  input {
    margin-top: 0.09375rem;
  }
  .option {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    color: var(--foreground);
  }
  img {
    width: 100%;
    aspect-ratio: 4 / 3;
    object-fit: cover;
    border-radius: var(--radius);
    outline: 1px solid var(--border);
    transition: outline-color 0.12s;
  }
  .chosen img {
    outline: 2px solid var(--interactive);
  }
  .pick {
    margin-left: 0.25rem;
    color: var(--interactive-text);
    font-size: 0.75rem;
  }
  .detail {
    font-size: 0.8125rem;
  }
  .detail,
  .quiet {
    color: var(--muted-foreground);
  }
  .add {
    margin-top: 0.625rem;
  }
  .dismiss {
    margin-left: auto;
  }
  .quiet-action {
    padding: 0;
    border: 0;
    background: none;
    color: var(--subtle-foreground);
    font: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
  }
  .quiet-action:hover {
    color: var(--foreground);
  }
  textarea {
    display: block;
    margin-top: 0.75rem;
    field-sizing: content;
    resize: none;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    margin-top: 1.75rem;
  }
  /* In line with the questions when they are numbered. */
  .card:has(.number) .actions,
  .card:has(.number) .problem {
    margin-left: 1.5rem;
  }
  .problem {
    margin-top: 0.5rem;
    color: var(--danger-foreground);
  }
  @media (hover: none) {
    .options {
      gap: 0.25rem;
    }
    label {
      padding-block: 0.5rem;
    }
    .add {
      margin-top: 0;
      padding-block: 0.625rem;
    }
    .actions :global(.ui-button) {
      min-height: 2.75rem;
    }
  }
</style>
