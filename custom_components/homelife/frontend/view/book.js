import { CARD_COUNT, CARD_GROUPS } from "../memory-cards.js";

const FINISHES = ["blush", "lavender", "gold"];
const TABS = ["journal", "book"];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class ViewBookMethods {
  selectJournalTab(tab) {
    this.journalTab = TABS.includes(tab) ? tab : "journal";
    this.refreshJournalDrawer();
    this.journalDrawerEl.scrollTop = 0;
  }

  onJournalTabKey(event) {
    const at = TABS.indexOf(this.journalTab);
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: TABS.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    this.selectJournalTab(TABS[(next + TABS.length) % TABS.length]);
    this.find(`[data-journal-tab="${this.journalTab}"]`).focus();
  }

  /** Show the chosen tab; the book is only built while it is open. */
  refreshJournalTabs() {
    this.find(".journal-tabs").setAttribute("aria-label", this.copy.journalTitle);
    for (const tab of TABS) {
      const button = this.find(`[data-journal-tab="${tab}"]`);
      const selected = tab === this.journalTab;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
      this.find(`#journal-panel-${tab}`).hidden = !selected;
    }
    if (this.journalTab === "book") this.refreshBook();
  }

  bookDate(seconds) {
    const date = new Date(seconds * 1000);
    if (!Number.isFinite(date.getTime())) return "";
    return date.toLocaleDateString(this.language === "ko" ? "ko-KR" : "en-US", { dateStyle: "medium", timeZone: this.homeTimeZone });
  }

  refreshBook() {
    const panel = this.find("#journal-panel-book");
    const book = this.room?.memory_book ?? { cards: {}, rewards: {} };
    const unlocked = this.room?.unlocks ?? [];
    const signature = JSON.stringify([book, unlocked, this.language, this.homeTimeZone]);
    if (panel.dataset.signature === signature) return;
    panel.dataset.signature = signature;
    const copy = this.copy;
    const seen = CARD_GROUPS.flatMap(group => group.cards).filter(([id]) => book.cards[id]).length;

    const progress = element("div", "book-progress");
    const count = copy.bookProgress.replace("{count}", String(seen)).replace("{total}", String(CARD_COUNT));
    const meter = element("progress");
    meter.max = CARD_COUNT;
    meter.value = seen;
    meter.setAttribute("aria-label", count);
    progress.append(element("strong", "", count), meter);

    const rewards = element("ul", "book-rewards");
    rewards.setAttribute("aria-label", copy.bookRewards);
    for (const finish of FINISHES) {
      const need = book.rewards?.[finish];
      if (!need) continue;
      const earned = unlocked.includes(finish);
      const state = earned ? copy.bookEarned : `${Math.min(seen, need)}/${need}`;
      rewards.append(element("li", earned ? "earned" : "",
        `${earned ? "✓" : "○"} ${copy[`finish_${finish}`]} — ${copy.bookRewardNeed.replace("{count}", String(need))} (${state})`));
    }

    const groups = CARD_GROUPS.map(group => {
      const section = element("section", "book-group");
      const list = element("ul", "book-cards");
      list.append(...group.cards.map(([id, glyph]) => this.bookCard(id, glyph, book.cards[id])));
      section.append(element("h3", "", copy[`bookGroup_${group.id}`]), list);
      return section;
    });
    panel.replaceChildren(progress, rewards, ...groups);
  }

  bookCard(id, glyph, card) {
    const copy = this.copy;
    const item = element("li", card ? "book-card" : "book-card unseen");
    item.dataset.card = id;
    const art = element("span", "book-art", glyph);
    art.setAttribute("aria-hidden", "true");
    const body = element("div", "book-body");
    if (!card) {
      const name = element("strong", "", "???");
      name.setAttribute("aria-hidden", "true");
      body.append(name, element("span", "visually-hidden", copy.bookUnseen), element("small", "", copy[`cardHint_${id}`]));
    } else {
      body.append(element("strong", "", copy[`card_${id}`]),
        element("small", "", copy.bookFirst.replace("{date}", this.bookDate(card.first))));
      if (card.count > 1) {
        body.append(element("small", "", copy.bookLast.replace("{date}", this.bookDate(card.last))
          .replace("{count}", String(card.count))));
      }
      const names = card.who.map(who => who.id === "mori" && who.name === "Mori" ? copy.residentName : who.name);
      if (names.length) body.append(element("small", "", copy.bookWith.replace("{names}", names.join(", "))));
    }
    item.append(art, body);
    return item;
  }
}
