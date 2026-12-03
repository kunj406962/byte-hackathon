# SWARM Lite game design

1. Allocate 100 points across aggression (combat), mobility (movement), metabolism (energy efficiency) and reproduction (splitting). Each gene takes 0–100 whole points.
2. Start a three-minute match with 25 organisms per species. Organisms seek food, consume energy, fight, starve and split. Offspring inherit the parent's genes with bounded random mutations.
3. Earn DNA when a colony feeds. Spend it on abilities and directed evolution. Grant DNA once per feeding event and validate the balance and cooldown before executing an ability. Rival AI uses the same rules.
4. Win by being the last species alive or having the most living organisms at timeout. Equal leading counts share a draw. If every species dies, there is no winner.

| Input                    | Action                                                                         | Scope    |
| ------------------------ | ------------------------------------------------------------------------------ | -------- |
| Left click / right click | Place a short-lived attract / repel pheromone for the player colony            | Required |
| Q                        | Bloodlust temporarily raises damage and energy cost                            | Required |
| R                        | Open directed evolution choices. The selected change affects future offspring. | Required |
| W / E                    | Mitosis accelerates splitting. Toxic Bloom denies an area.                     | Stretch  |

Required presentation includes the genome editor, visible feedback for tactics, population and DNA, timer, cooldowns, results and replay. Tune numerical costs and cooldowns together once the loop is playable. Nutrient blooms, famine, particles, audio and population charts are stretch features. The game runs entirely in the browser.

The foundation preview exercises the match clock and result rules with fixed colony data. Tactical controls, genetic mutations and other organism behavior are scheduled for team implementation.
