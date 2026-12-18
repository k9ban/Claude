/*
  vote.js: the JavaScript that powers the vote form on My Station.

  JavaScript is the programming language that runs inside the browser.
  This file:
    1. asks the vote helper for the current totals and shows them
    2. when the form is submitted, sends the vote and shows a thank-you
*/

// The web address of the vote helper (the Cloudflare Worker).
const VOTE_API = "https://votes.k9ban.net";

// Find the pieces of the page we need to work with.
const form = document.getElementById("vote-form");
const message = document.getElementById("vote-message");

// Put the numbers into the boxes on the page.
function showTotals(totals) {
  for (const [radio, count] of Object.entries(totals)) {
    const span = document.querySelector(`[data-count="${radio}"]`);
    if (span) span.textContent = count;
  }
}

// 1. Load the totals when the page opens.
fetch(VOTE_API + "/results")
  .then((response) => response.json())
  .then(showTotals)
  .catch(() => { /* if the helper is down, the boxes just show a dash */ });

// 2. Handle the Vote button.
form.addEventListener("submit", async (event) => {
  event.preventDefault(); // stop the browser from reloading the page

  const data = new FormData(form);
  const button = form.querySelector("button");
  button.disabled = true;
  message.textContent = "Sending your vote...";

  try {
    const response = await fetch(VOTE_API + "/vote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        radio: data.get("radio"),
        callsign: data.get("callsign"),
        comment: data.get("comment"),
      }),
    });
    const result = await response.json();
    if (result.totals) showTotals(result.totals);

    if (response.ok) {
      message.textContent = "Thanks for voting! 73";
      form.reset();
            showComments(); // refresh the list after a new vote
    } else {
      message.textContent = result.error || "Something went wrong. Please try again.";
    }
  } catch {
    message.textContent = "Couldn't reach the vote server. Please try again later.";
  }
  button.disabled = false;
});

// 3. Show the newest comments under the form.
function showComments() {
  fetch(VOTE_API + "/comments")
    .then((response) => response.json())
    .then((comments) => {
      if (comments.length === 0) return; // keep "No comments yet"
      const list = document.getElementById("vote-comments");
      list.innerHTML = ""; // clear the list
      for (const c of comments) {
        const item = document.createElement("li");
        // Callsign first, in bold (or "Anonymous" if they left it blank)
        const who = document.createElement("strong");
        // textContent shows text exactly as typed, so nobody can sneak code onto the page
        who.textContent = (c.callsign || "Anonymous") + ": ";
        // Then the comment and which radio they picked
        item.append(who, `"${c.comment}" (voted ${c.radio})`);
        list.appendChild(item);
      }
    })
    .catch(() => {});
}

showComments(); // run it when the page opens

