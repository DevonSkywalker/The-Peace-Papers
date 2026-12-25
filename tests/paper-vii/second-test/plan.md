# Paper VII, the next test: a settled rule of succession against removability

*For Devon Summerhayes. Written on 13 December 2026, after your Go of 18:48 and before any outcome was looked at. Only the predictors and their coverage were checked: how the office’s category and the leader’s entry overlap, and which countries match between the files. Nothing here changes paper VII.*

## The reading, as paper VII v0.32 states it

“**What the test suggests (Interpretive).** What protects a seat may be a settled rule of succession, by vote or by birth, more than removability as such: a seat taken by force has no rule but force, and what was seized invites seizure. The next test codes the rule of succession apart from removability; the reading would be wrong if, at the same removability, seats with a settled rule of succession were attacked as often as seats without one.”

## The data

The four files of the H1 run on the official files (run D, tests/VII_H1/official_runs.md): the Powell and Thyne coup list, official, version 2026.08.29; Polity5, p5v2018 (checked copy); Maddison 2023 (checked workbook); Archigos 4.1 (checked Stata file).

## How the rule of succession is coded

- **Settled:** the leader in office on 31 December of the year before came to power by the regime’s own rules (Archigos’s entry code “Regular”).
- **Not settled:** that leader came to power irregularly, against the rules (Archigos’s “Irregular”).
- **Left out of the primary model:** leaders installed by another state (“Foreign Imposition”), entries coded “Unknown”, and years in which no leader is found.
- **Country codes:** where Polity’s codes differ from Archigos’s (the Correlates of War codes), they are matched: 364 to 365, 769 to 770, 818 to 816, 626 to 625, 529 to 530, 342 and 347 to 345, 525 to 626, and 679 to 678. Archigos has no leaders for Montenegro after 2006, which is left out.

## The rest, as in H1

- **Unit:** the country-year, now from 1951 to 2015, since Archigos 4.1 ends in 2015.
- **Office:** Polity5’s executive recruitment code for the year before, coded as in H1 (removable, hereditary, seized, other; years after an interruption, interregnum or transition left out).
- **Outcome:** at least one coup attempt in the country that year (Powell and Thyne).
- **Controls:** the logarithm of GDP per person the year before (Maddison 2023), and the logarithm of one plus Polity’s DURABLE the year before.
- **Model:** logistic regression with errors allowing for repeated years within a country; odds ratios with 95% intervals.

## The primary model, and what counts

- **Model B:** the office’s category (removable as the reference), the leader’s entry (irregular against regular), wealth and regime age.
- **The reading is supported** if the odds ratio for a leader who came in irregularly, against one who came in by the rules, is above 1 with its whole 95% interval above 1.
- **The reading fails its own test** if that interval includes 1 or lies below it: at the same removability, seats with a settled rule are then attacked about as often as seats without one.

## Reported whatever they show

1. **Model A beside model B:** the same rows without the leader’s entry, to show how far the seized category’s odds ratio changes once the entry is in the model. If what protects a seat is the settled rule more than removability, the seized ratio should move toward 1 (Interpretive; not part of the verdict).
2. **Within each kind of office:** the entry’s odds ratio from a separate model for hereditary, seized and other offices (with wealth and regime age), with the counts; for removable offices the counts only, since nearly every elected leader came in by the rules.

## Checks fixed now

1. An indicator for each decade.
2. Leaders installed by another state counted as not settled.
3. Successful coups only.
4. Wider categories, as in H1’s second check.
5. The leader’s years in office by 31 December of the year before (the logarithm of one plus the years) added as a control, to tell an unsettled rule apart from a recent coup.

## What this test cannot show

- **The same coups:** the reading arose from H1’s result on these data, so this test can support it but cannot settle it; a test on data not yet seen would.
- **One transfer:** “settled” is read from how the present leader came in; a rule that has held over many transfers is more settled than one that has held once.
- **H1’s limits:** the chief executive’s office stands in for the office each attempt targeted; the result is an association, not a cause; three of the four files are checked copies, not the official downloads.

## How it will be reported

In full, whichever way it comes out: the counts, the odds ratios, the intervals and the five checks. Paper VII changes only at your word.
