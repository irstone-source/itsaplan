# The factory

Cambray Design Ltd. Draft, 4 December 2026. For Jo, Tim, Zak and anyone who delivers work
for us.

It's a Plan is our factory. That's our delivery.

Someone buys it, the work goes into It's a Plan, we deliver it, the outcome is proven, and
we are paid. The shop is where people buy. It's a Plan is where the order is made and
shipped. The two are connected.

## Why

At the moment we meet every morning and react to what clients ask for. We are moving to
routines that repeat, run through It's a Plan, so we know what has to happen each week.

Clients care about one thing: are they getting what they pay for? If we take the money up
front and keep them told about delivery, most problems go away. Input this, output this,
tick.

## How work moves

1. **Payment.** A client buys on our website or in the shop.
2. **Onboarding.** The client goes through onboarding, so we know what they bought and
   what they need.
3. **Work packet.** The work arrives in It's a Plan as a ticket and goes to its owner.
4. **The work.** The owner starts the ticket on their computer (`plan-time start CON-12`)
   and does the job.
5. **The evidence docket.** At the finish, the computer turns what was done into a docket:
   a timeline of the apps and websites used, the time spent, and the screenshots taken
   while the ticket was open. The owner adds a line on what shows the work is done, or
   what is blocking it.
6. **Sign off.** The owner checks the docket on their own computer, unticks anything they
   do not want sent, and attaches it.
7. **Proof.** Plan stamps the docket with a number, the time and a fingerprint, so any
   later change shows. It goes on the ticket. A lead approves it or returns it with a note.
   Approved means delivered, and the docket is the evidence we send back to say it's done.

Paid, onboarded, made, proven.

## How the factory works

What you do in Plan at each step:

1. **An order arrives.** A Stripe payment, or **Orders, New order** for an order paid
   another way, creates the order, the client's initiative and one ticket per work packet,
   assigned to the packet's owner. Nothing is emailed to the client at this point.
2. **The client answers.** After paying, the client is shown the onboarding page. On
   **Orders**, open the order to copy the onboarding link or click **Send onboarding
   link**. The answers and files go on the first ticket as a comment, and the tickets
   move from the backlog to ready.
3. **You do the work.** Run `plan-time start CON-12`, work, then `plan-time finish CON-12`.
   Check the review page, untick anything you do not want sent, write what shows the work
   is done, and click **Attach**.
4. **A lead approves.** On the ticket, a lead who is not you clicks **Approve** or
   **Return**.
5. **The client gets the proof.** On the approved docket, the lead clicks **Send proof to
   client**, reads the email, chooses whether to include hours and screenshots, and clicks
   send. The email goes only on that click. The client's order page then shows the packet
   as done with the proof.

The client's order page shows packet names, their state and the proofs a lead sent. It
never shows who did the work, your activity or your window titles.

## What it means for you

A docket is your proof that the work happened and when. It is a record you check and sign,
not a report someone writes about you.

Approved dockets are billed hours. Everything else is other work: useful, unbilled or
slow. We look at it lightly and only chase it if it becomes a problem.

Your salary does not change with dockets. We are developing bonuses on top, and approved
dockets are the record they will be built on: what you delivered, proven.

The habit is simple. Open the ticket, do the work, attach the docket.

## What stays on your computer

- Activity is read on your computer and turned into the docket there.
- Window titles stay on your computer. They are shown to you on the review page and never
  sent.
- Nothing is sent until you approve it on your own computer. The one exception is a
  heartbeat that says the agent is running; it contains no activity.
- Screenshots are only taken while a ticket is open, and not while you are away or a
  private app is in front. You see every one before anything is sent.
- No keystrokes, full web addresses, document contents or messages are read.
- Banking, health and personal messaging are on the private list from the start. Add your
  own with `plan-time private add`.
- `plan-time sent` lists everything your computer has ever sent.

The data is not used to rate you. It is used to bill clients and to prove delivery.

## More hands, same factory

If the work is set up as a system, more people can do it. Jo is good at brand interviews.
Plenty of others are too, and if we give them the system they will do a good interview.
The same goes for SEO and the other jobs we can hand out.

So a ticket can go to one of us, to an outsource partner with a login, or to an AI agent.
When an agent works a ticket, Plan drafts a docket of its run: what it did, the tools it
used and its answer. A person approves it before it goes on the ticket. Same packet in,
same proof out.

## Detail

The full privacy detail, what is kept and for how long, and your rights are in
[time-capture-notice.md](time-capture-notice.md). Questions to Ian, ian@cambraydesign.co.uk.
