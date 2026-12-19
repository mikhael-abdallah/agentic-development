import { notFound } from "next/navigation";
import { Lesson } from "@/features/simulation/Learn";
import { topics } from "@/features/simulation/lessons";
import { learnMetadata } from "@/features/simulation/learnMetadata";

interface Props { params: Promise<{ slug: string }> }

export function generateStaticParams() {
  return topics.map(slug => ({ slug }));
}

async function resolve({ params }: Props) {
  const { slug } = await params;
  return topics.find(t => t === slug) ?? notFound();
}

export async function generateMetadata(props: Props) {
  return learnMetadata(await resolve(props));
}

export default async function Page(props: Readonly<Props>) {
  const topic = await resolve(props);
  return <Lesson key={topic} topic={topic} />;
}
