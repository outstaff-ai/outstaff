---
title: "0045: A standing request for changes is always re-reviewed"
description: The review-round cap stops only a teammate whose last review only commented. A teammate whose request for changes still stands is woken by the author's next change whatever the round, a queued re-review with nothing new is dropped before it runs, and the review that reaches the cap tells the human.
sidebar:
  order: 45
---

**Status:** accepted ([issue 762](https://github.com/outstaff-ai/outstaff/issues/762)). Amends [0030](/decisions/0030-peers-review-pull-requests/): "The loop ends" and "The human is told when it is their turn".

## Context

0030 stops waking a teammate after `policies.review.max_rounds` rounds of its review without an approval, whatever that review was. On the code host a request for changes blocks the merge until its reviewer approves, and only that reviewer can lift it: a human cannot mention a GitHub App to wake it. So the cap could leave a pull request blocked for good.

That happened on the acme team. alex reviewed sam's pull request and requested changes. sam's thread replies and push woke alex, and in round 2 alex found a real bug and requested changes again. The same replies and push had reached alex's round while it ran, so the office queued a follow-up round of it, round 3. That round found nothing new and left a comment review with text, which counts as a round. That was the cap. sam pushed the real fix a minute later, and the office did not wake alex. The request for changes stood.

The human was not told either. 0030 sends the held review notice when the peer approves or reaches the cap, but nothing sent a notice at the cap itself: the "capped" ending existed in the message but no policy made one. The notice went only with the author's next hand-back, and that one was lost without a trace. The office log has the notice held while the checks on the new head ran, then the checks passed, then no notify line at all. Two hours later the peer approved, and its notice was dropped as "told of these heads already". The notice desk had done two things wrong when the checks passed:

- It found nothing new to send. A notice without the agent's own words is not news when the human heard of the ticket and its pull request within the hour, so the message came out empty, and nothing was logged.
- It still recorded the new head as told. The desk saved what the notices put in front of the human for every notice it judged due, whether or not a message carried it.

So the human never heard of the new head, and the peer's approval at that head was taken as old news.

## Decision

- **A standing request for changes is re-reviewed whatever the round.** The author's push, reply or comment wakes a teammate whose request for changes still stands (`re_review`), past `max_rounds` too. The cap stops only a teammate whose last review only commented, so endless comment-only rounds still end. A trusted human's approval over a request for changes wakes its teammate, as before.
- **The wake says where the round stands.** Below the cap it says "round N of M". At the cap it says it is the last round, and past it, "round N, past `max_rounds` (M)". From the last round on, the wake says the human decides what is still in dispute. The teammate approves if nothing blocks any more, or requests changes saying only what still blocks. To a teammate whose request for changes stands, the wake also says that the request stands until it approves, that a comment-only review leaves it standing, and that the author's next change wakes it again. To one whose last review only commented, it says that its rounds end there unless it requests changes. `process/peer-review.md` and `process/review-loop.md` say the same.
- **A queued re-review with nothing new does not run.** When a queued `re_review` is about to start, the office reads the pull request's reviews, conversation and review threads from the code host. It drops the item when all of these hold:
  - the reviewer's latest round is on the head the work state has;
  - the author has not commented or replied since that round;
  - nobody outside the team's agents has approved since.

  That catches the round queued for the same push and replies while the round that answered them ran, including a follow-up round of late input. The item is canceled before it is offered, so it costs no run, no loop-guard count and no round. Its journal says why. A follow-up round that carries an answer to the reviewer's own question always runs. So does any item when the code host cannot list reviews or does not answer within 10 seconds. It reads the host rather than the work state, because the reviewer's own review may not have reached the office yet when the follow-up round would start.

- **The review that reaches the cap tells the human.** A teammate's review that is its `max_rounds`-th round without an approval, on a review the office asked for, ends the peer review for the notice. The held notice goes, with the number of rounds and the must-fix threads still open: "Peer review by alex reached its cap of 3 rounds without an approval: you decide what is still in dispute." The teammate is still woken by the author's next change while its request for changes stands. Its later approval tells the human again.
- **The notice desk records only what it sent, and says why it sent nothing.** A head whose checks passed, and that the human was not told of, is news. That holds even when the ticket was told within the hour. The desk records a head as told only for a notice a message carried. The end of a peer review (an approval, or the cap) is news at any head, so it is never dropped as "told of these heads already". Every way a notice leaves the desk without being sent is logged: checks failed, pull requests closed, ticket blocked, told of these heads already, told of it within the hour, told elsewhere (a reply in a chat thread takes its place), superseded (a blocked notice), and no chat identity.
- **A review notice waits for the author's next round, instead of being dropped.** While more work of the same agent on the ticket or its pull requests is queued or running, a review notice waits. If that round hands back as done, the two notices go as one message, with the latest words. If it hands back silently, the waiting notice goes on its own, since it is still the news. A held review notice whose ticket went to blocked meanwhile is dropped, because the blocked hand-back tells who needs to know. Blocked notices are still dropped by the reply to the block.

## Consequences

- A teammate's request for changes can no longer outlive the author's fix: each change the author makes gets its re-review. A teammate that requests changes again and again keeps the loop going. `agent_loop_guard` still limits every wake, and the human has been told at the cap.
- A duplicate re-review costs no run and no round, so the cap counts real rounds.
- The human always hears when the review loop reaches the cap, whatever the author's next round hands back. They also hear of each new head whose checks passed, and of a peer's approval.
- Starting a `re_review` reads the code host three times (reviews, conversation, threads). That cost applies to re-reviews only.
- The code host's review list now carries each review's text (`PullRequestReview.body`), so a reply in a thread is told apart from a round.
