(() => {
  const feed = document.querySelector('.access-feed-lines');
  if (!feed) return;
  const lines = [...feed.querySelectorAll('span')].map(element => ({
    element,
    characters: Array.from(element.textContent)
  }));
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  async function typeFeed() {
    for (const {element} of lines) element.hidden = true;
    for (const {element, characters} of lines) {
      element.textContent = '';
      element.hidden = false;
      for (const character of characters) {
        element.textContent += character;
        await wait(24);
      }
      await wait(180);
    }
  }

  void typeFeed();
})();
