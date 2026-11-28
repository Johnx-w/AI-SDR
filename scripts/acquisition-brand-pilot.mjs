import { subjectName } from '../server/acquisition-subject.mjs';

// Isolated comparison only. Locations come from independently checked official pages.
export function brandPilotEntries(stores, officialSites) {
  return stores.map(({ name, city, source_url }) => {
    const matches = officialSites.filter(
      (site) => subjectName(site.name) === subjectName(name) && site.cities.includes(city),
    );
    const sites = [...new Set(matches.map((site) => site.website))];
    return {
      name,
      city,
      source_url,
      role: 'retailer',
      ...(sites.length === 1 && { website: sites[0] }),
    };
  });
}
