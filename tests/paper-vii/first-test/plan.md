# Paper VII, H1: the analysis plan, fixed before any result

*For Devon Summerhayes. Written on 13 December 2026, after your Go of 17:38 and before any outcome was looked at. The data were opened only to check their columns and coverage. Nothing here changes paper VII.*

## The hypothesis, as paper VII states it

“**H1. Removable offices are defended less.** Prediction: offices that pass by term or recall are the target of coups and succession violence at a lower rate than seats that are hereditary or were seized, controlling for wealth and regime age. Design: the Powell and Thyne coup dataset (2011) and its successors, coded for the mode of succession of the office attacked. What would count against it: no difference in attempt rates once regime age and wealth are controlled, which would mean that removability does not lower the cost of losing the seat.”

## The data

All four are copies kept on GitHub by other researchers, not the official downloads, which this workspace cannot reach. Each is pinned by its commit and checksum; before anything is published, the result must be run again on the official files.

| Data | Copy used | Checksum (first 20 characters) |
|---|---|---|
| Powell and Thyne, coups and coup attempts, version 2023.09.08 (1950 to 2023) | reddylee/PhD-Coup-Survival, commit c60047a | 6d0698517330711ab090 |
| Archigos 4.1, political leaders and how they left office (to 2015) | the same repository | ff88782de64ae544ba92 |
| Polity IV, version 2018 (regime codes, 1800 to 2018) | jenna-jordan/international-relations-database-extended, commit 1f9f848 | 63dbd7a40a1a45fb490a |
| Maddison Project Database 2023, GDP per person | datasets/gdp-per-capita-long-run, commit 9aa1f57 | 10cd2cd726bcb5032878 |

## How the office is coded

The unit is the country-year, from 1951 to 2018, for the countries Polity IV covers. The mode of the office is Polity IV’s executive recruitment code (EXREC), which records how the chief executive comes to power. It is taken from the year before, because Polity codes each year as it stands at its end, so a successful coup would otherwise turn its own year into a seized one.

- **Removable, by term or recall:** competitive election (EXREC 8).
- **Hereditary:** ascription, succession by birthright (EXREC 1), and the dual executive of an ascriptive and a designated ruler (EXREC 2).
- **Seized:** self-selection by seizure of power (EXREC 4).
- **Other:** designation within an elite, gradual transition from seizure, the dual executive with an elected ruler, and transitional or restricted election (EXREC 3, 5, 6 and 7). These stay in the model, but H1 does not compare them.
- **Left out:** years whose previous year carries Polity’s codes for interruption, interregnum or transition.

## The outcome, the controls and the model

- **Primary outcome:** at least one coup attempt, failed or successful, in the country that year (Powell and Thyne).
- **Wealth:** the logarithm of GDP per person, from the year before (Maddison 2023).
- **Regime age:** the logarithm of one plus Polity’s DURABLE, the years since the last regime change, from the year before.
- **Model:** logistic regression of the outcome on the office’s mode (removable as the reference), wealth and regime age, with standard errors allowing for repeated years within a country. The result is given as odds ratios with 95% intervals.

## What counts as support, and what counts against

- **H1 holds** if the odds of a coup attempt are higher for hereditary offices and for seized offices than for removable ones, both intervals lying above 1.
- **H1 holds in part** if one of the two does.
- **H1 fails** if neither does: no difference in attempt rates once regime age and wealth are controlled, the paper’s own test.

## Checks fixed now, reported whatever they show

1. The same model with an indicator for each decade, since coups grew rarer after the Cold War.
2. Wider categories: removable as EXREC 6, 7 and 8; seized as EXREC 4 and 5.
3. Successful coups only.
4. Any irregular removal of a leader that year in Archigos (1951 to 2015), for the paper’s “succession violence”.

## What this test cannot show

- Polity records how a country fills its chief executive’s office, not the office each attempt targeted, so the paper’s “office attacked” is approximated by the chief executive’s office.
- The data are observational: a difference would be an association, not proof that removability causes fewer attempts.
- Coups are rare events, and the four copies have to be checked against their official sources before any result is published.

## How it will be reported

In full, whichever way it comes out: the counts, the odds ratios, the intervals and the four checks. Paper VII changes only at your word.
