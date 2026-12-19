import { Learn } from "@/features/simulation/Learn";
import { learnMetadata } from "@/features/simulation/learnMetadata";

export const metadata = learnMetadata();

export default function Page() {
  return <Learn />;
}
