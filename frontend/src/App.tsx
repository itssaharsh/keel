import { First } from "./first/First";
import { Footer } from "./Footer";
import { Live } from "./live/Live";
import { Refusals } from "./Refusals";
import { run } from "./site";

/** One route, three bands: the recorded run, the same steps live, what is refused. */
export function App() {
  return (
    <>
      <main>
        <First run={run} />
        <Live />
        {run && <Refusals run={run} />}
      </main>
      <Footer run={run} />
    </>
  );
}
