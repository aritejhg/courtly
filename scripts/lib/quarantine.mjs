export function partitionListings(parsedResults, validateParsedResult, parserFailure) {
  const quarantined = [];
  const accepted = parsedResults.filter((part) => {
    const failure = validateParsedResult(part);
    if (!failure) {
      if (part.issues.length && part.listing.status === 'active') part.listing.status = 'incomplete';
      return true;
    }
    if (failure.failures.some(({ code }) => !['COMMUNITY_CLUB_TYPE_MISMATCH', 'MALFORMED_VENUE_NAME'].includes(code))) {
      throw parserFailure('Invalid venue catalog or coordinate mapping.', { failure });
    }
    quarantined.push(failure);
    return false;
  });
  return { accepted, quarantined };
}
