import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { papers } from '../../../catalog';

export function getStaticPaths() {
  return papers.filter((paper) => paper.pdf).map((paper) => ({
    params: { slug: paper.slug },
    props: { slug: paper.slug },
  }));
}

export async function GET({ props }: { props: { slug: string } }) {
  const pdf = await readFile(resolve('.generated/pdfs', props.slug, 'paper.pdf'));
  return new Response(new Uint8Array(pdf), { headers: { 'Content-Type': 'application/pdf' } });
}
