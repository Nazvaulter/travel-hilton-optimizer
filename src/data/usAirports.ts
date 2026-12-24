export interface UsAirport {
  iata: string;
  name: string;
  city: string;
  state: string;
  lat: number;
  lng: number;
}

export interface NearestAirportMatch {
  airport: UsAirport;
  straightLineMiles: number;
  drivingMiles: number;
}

export const US_STATE_NAMES_TO_CODES: Record<string, string> = {
  ALABAMA: 'AL',
  ALASKA: 'AK',
  ARIZONA: 'AZ',
  ARKANSAS: 'AR',
  CALIFORNIA: 'CA',
  COLORADO: 'CO',
  CONNECTICUT: 'CT',
  DELAWARE: 'DE',
  'DISTRICT OF COLUMBIA': 'DC',
  FLORIDA: 'FL',
  GEORGIA: 'GA',
  HAWAII: 'HI',
  IDAHO: 'ID',
  ILLINOIS: 'IL',
  INDIANA: 'IN',
  IOWA: 'IA',
  KANSAS: 'KS',
  KENTUCKY: 'KY',
  LOUISIANA: 'LA',
  MAINE: 'ME',
  MARYLAND: 'MD',
  MASSACHUSETTS: 'MA',
  MICHIGAN: 'MI',
  MINNESOTA: 'MN',
  MISSISSIPPI: 'MS',
  MISSOURI: 'MO',
  MONTANA: 'MT',
  NEBRASKA: 'NE',
  NEVADA: 'NV',
  'NEW HAMPSHIRE': 'NH',
  'NEW JERSEY': 'NJ',
  'NEW MEXICO': 'NM',
  'NEW YORK': 'NY',
  'NORTH CAROLINA': 'NC',
  'NORTH DAKOTA': 'ND',
  OHIO: 'OH',
  OKLAHOMA: 'OK',
  OREGON: 'OR',
  PENNSYLVANIA: 'PA',
  'RHODE ISLAND': 'RI',
  'SOUTH CAROLINA': 'SC',
  'SOUTH DAKOTA': 'SD',
  TENNESSEE: 'TN',
  TEXAS: 'TX',
  UTAH: 'UT',
  VERMONT: 'VT',
  VIRGINIA: 'VA',
  WASHINGTON: 'WA',
  'WEST VIRGINIA': 'WV',
  WISCONSIN: 'WI',
  WYOMING: 'WY',
};

export const VALID_US_STATE_CODES = new Set<string>(Object.values(US_STATE_NAMES_TO_CODES));

export const US_AIRPORTS: UsAirport[] = [
  // Northeast & Mid-Atlantic
  { iata: 'PHL', name: 'Philadelphia Intl', city: 'Philadelphia', state: 'PA', lat: 39.8744, lng: -75.2424 },
  { iata: 'ABE', name: 'Lehigh Valley Intl', city: 'Allentown', state: 'PA', lat: 40.6521, lng: -75.4408 },
  { iata: 'MDT', name: 'Harrisburg Intl', city: 'Harrisburg', state: 'PA', lat: 40.1935, lng: -76.7634 },
  { iata: 'PIT', name: 'Pittsburgh Intl', city: 'Pittsburgh', state: 'PA', lat: 40.4915, lng: -80.2329 },
  { iata: 'EWR', name: 'Newark Liberty Intl', city: 'Newark', state: 'NJ', lat: 40.6895, lng: -74.1745 },
  { iata: 'TTN', name: 'Trenton-Mercer', city: 'Trenton', state: 'NJ', lat: 40.2767, lng: -74.8135 },
  { iata: 'ACY', name: 'Atlantic City Intl', city: 'Atlantic City', state: 'NJ', lat: 39.4576, lng: -74.5772 },
  { iata: 'JFK', name: 'John F. Kennedy Intl', city: 'New York', state: 'NY', lat: 40.6413, lng: -73.7781 },
  { iata: 'LGA', name: 'LaGuardia', city: 'New York', state: 'NY', lat: 40.7769, lng: -73.874 },
  { iata: 'HPN', name: 'Westchester County', city: 'White Plains', state: 'NY', lat: 41.067, lng: -73.7076 },
  { iata: 'ISP', name: 'Long Island MacArthur', city: 'Islip', state: 'NY', lat: 40.7952, lng: -73.1002 },
  { iata: 'ALB', name: 'Albany Intl', city: 'Albany', state: 'NY', lat: 42.7483, lng: -73.8017 },
  { iata: 'SYR', name: 'Syracuse Hancock Intl', city: 'Syracuse', state: 'NY', lat: 43.1112, lng: -76.1063 },
  { iata: 'ROC', name: 'Frederick Douglass Greater Rochester', city: 'Rochester', state: 'NY', lat: 43.1189, lng: -77.6724 },
  { iata: 'BUF', name: 'Buffalo Niagara Intl', city: 'Buffalo', state: 'NY', lat: 42.9405, lng: -78.7322 },
  { iata: 'BOS', name: 'Boston Logan Intl', city: 'Boston', state: 'MA', lat: 42.3656, lng: -71.0096 },
  { iata: 'PVD', name: 'Rhode Island T.F. Green Intl', city: 'Providence', state: 'RI', lat: 41.724, lng: -71.4282 },
  { iata: 'BDL', name: 'Bradley Intl', city: 'Hartford', state: 'CT', lat: 41.9389, lng: -72.6832 },
  { iata: 'MHT', name: 'Manchester-Boston Regional', city: 'Manchester', state: 'NH', lat: 42.9326, lng: -71.4357 },
  { iata: 'PWM', name: 'Portland Intl Jetport', city: 'Portland', state: 'ME', lat: 43.6462, lng: -70.3093 },
  { iata: 'BGR', name: 'Bangor Intl', city: 'Bangor', state: 'ME', lat: 44.8074, lng: -68.8281 },
  { iata: 'BTV', name: 'Patrick Leahy Burlington Intl', city: 'Burlington', state: 'VT', lat: 44.4719, lng: -73.1533 },
  { iata: 'BWI', name: 'Baltimore/Washington Intl', city: 'Baltimore', state: 'MD', lat: 39.1774, lng: -76.6684 },
  { iata: 'DCA', name: 'Ronald Reagan Washington National', city: 'Washington', state: 'DC', lat: 38.8512, lng: -77.0402 },
  { iata: 'IAD', name: 'Washington Dulles Intl', city: 'Dulles', state: 'VA', lat: 38.9531, lng: -77.4565 },
  { iata: 'RIC', name: 'Richmond Intl', city: 'Richmond', state: 'VA', lat: 37.5052, lng: -77.3197 },
  { iata: 'ORF', name: 'Norfolk Intl', city: 'Norfolk', state: 'VA', lat: 36.8946, lng: -76.2012 },
  { iata: 'ROA', name: 'Roanoke-Blacksburg Regional', city: 'Roanoke', state: 'VA', lat: 37.3255, lng: -79.9754 },
  { iata: 'CHO', name: 'Charlottesville-Albemarle', city: 'Charlottesville', state: 'VA', lat: 38.1386, lng: -78.4529 },
  { iata: 'CRW', name: 'West Virginia Intl Yeager', city: 'Charleston', state: 'WV', lat: 38.3731, lng: -81.5932 },

  // Southeast & Carolinas
  { iata: 'CLT', name: 'Charlotte Douglas Intl', city: 'Charlotte', state: 'NC', lat: 35.214, lng: -80.9431 },
  { iata: 'RDU', name: 'Raleigh-Durham Intl', city: 'Raleigh', state: 'NC', lat: 35.8801, lng: -78.788 },
  { iata: 'GSO', name: 'Piedmont Triad Intl', city: 'Greensboro', state: 'NC', lat: 36.0978, lng: -79.9373 },
  { iata: 'AVL', name: 'Asheville Regional', city: 'Asheville', state: 'NC', lat: 35.4362, lng: -82.5418 },
  { iata: 'ILM', name: 'Wilmington Intl', city: 'Wilmington', state: 'NC', lat: 34.2706, lng: -77.9026 },
  { iata: 'CHS', name: 'Charleston Intl', city: 'Charleston', state: 'SC', lat: 32.8986, lng: -80.0405 },
  { iata: 'HHH', name: 'Hilton Head Island', city: 'Hilton Head Island', state: 'SC', lat: 32.2244, lng: -80.6975 },
  { iata: 'MYR', name: 'Myrtle Beach Intl', city: 'Myrtle Beach', state: 'SC', lat: 33.6797, lng: -78.9283 },
  { iata: 'GSP', name: 'Greenville-Spartanburg Intl', city: 'Greenville', state: 'SC', lat: 34.8957, lng: -82.2189 },
  { iata: 'CAE', name: 'Columbia Metropolitan', city: 'Columbia', state: 'SC', lat: 33.9388, lng: -81.1195 },
  { iata: 'SAV', name: 'Savannah/Hilton Head Intl', city: 'Savannah', state: 'GA', lat: 32.1276, lng: -81.2021 },
  { iata: 'ATL', name: 'Hartsfield-Jackson Atlanta Intl', city: 'Atlanta', state: 'GA', lat: 33.6407, lng: -84.4277 },
  { iata: 'AGS', name: 'Augusta Regional', city: 'Augusta', state: 'GA', lat: 33.3699, lng: -81.9645 },
  { iata: 'JAX', name: 'Jacksonville Intl', city: 'Jacksonville', state: 'FL', lat: 30.4941, lng: -81.6879 },
  { iata: 'MCO', name: 'Orlando Intl', city: 'Orlando', state: 'FL', lat: 28.4312, lng: -81.3081 },
  { iata: 'SFB', name: 'Orlando Sanford Intl', city: 'Sanford', state: 'FL', lat: 28.7776, lng: -81.2375 },
  { iata: 'TPA', name: 'Tampa Intl', city: 'Tampa', state: 'FL', lat: 27.9755, lng: -82.5332 },
  { iata: 'PIE', name: 'St. Pete-Clearwater Intl', city: 'Clearwater', state: 'FL', lat: 27.9102, lng: -82.6874 },
  { iata: 'SRQ', name: 'Sarasota Bradenton Intl', city: 'Sarasota', state: 'FL', lat: 27.3954, lng: -82.5544 },
  { iata: 'RSW', name: 'Southwest Florida Intl', city: 'Fort Myers', state: 'FL', lat: 26.5362, lng: -81.7552 },
  { iata: 'PGD', name: 'Punta Gorda', city: 'Punta Gorda', state: 'FL', lat: 26.9202, lng: -81.9905 },
  { iata: 'PBI', name: 'Palm Beach Intl', city: 'West Palm Beach', state: 'FL', lat: 26.6832, lng: -80.0956 },
  { iata: 'FLL', name: 'Fort Lauderdale-Hollywood Intl', city: 'Fort Lauderdale', state: 'FL', lat: 26.0742, lng: -80.1506 },
  { iata: 'MIA', name: 'Miami Intl', city: 'Miami', state: 'FL', lat: 25.7959, lng: -80.287 },
  { iata: 'EYW', name: 'Key West Intl', city: 'Key West', state: 'FL', lat: 24.5561, lng: -81.7596 },
  { iata: 'TLH', name: 'Tallahassee Intl', city: 'Tallahassee', state: 'FL', lat: 30.3965, lng: -84.3503 },
  { iata: 'DAB', name: 'Daytona Beach Intl', city: 'Daytona Beach', state: 'FL', lat: 29.1799, lng: -81.0581 },
  { iata: 'MLB', name: 'Melbourne Orlando Intl', city: 'Melbourne', state: 'FL', lat: 28.1028, lng: -80.6453 },
  { iata: 'GNV', name: 'Gainesville Regional', city: 'Gainesville', state: 'FL', lat: 29.6901, lng: -82.2718 },
  { iata: 'ECP', name: 'Northwest Florida Beaches Intl', city: 'Panama City', state: 'FL', lat: 30.3582, lng: -85.7954 },
  { iata: 'VPS', name: 'Destin-Fort Walton Beach', city: 'Valparaiso', state: 'FL', lat: 30.4832, lng: -86.5254 },
  { iata: 'PNS', name: 'Pensacola Intl', city: 'Pensacola', state: 'FL', lat: 30.4734, lng: -87.1866 },
  { iata: 'BHM', name: 'Birmingham-Shuttlesworth Intl', city: 'Birmingham', state: 'AL', lat: 33.5629, lng: -86.7535 },
  { iata: 'HSV', name: 'Huntsville Intl', city: 'Huntsville', state: 'AL', lat: 34.6372, lng: -86.7751 },
  { iata: 'MOB', name: 'Mobile Regional', city: 'Mobile', state: 'AL', lat: 30.6912, lng: -88.2428 },
  { iata: 'MGM', name: 'Montgomery Regional', city: 'Montgomery', state: 'AL', lat: 32.3006, lng: -86.394 },
  { iata: 'JAN', name: 'Jackson-Medgar Wiley Evers Intl', city: 'Jackson', state: 'MS', lat: 32.3112, lng: -90.0759 },
  { iata: 'GPT', name: 'Gulfport-Biloxi Intl', city: 'Gulfport', state: 'MS', lat: 30.4073, lng: -89.0701 },
  { iata: 'BNA', name: 'Nashville Intl', city: 'Nashville', state: 'TN', lat: 36.1263, lng: -86.6774 },
  { iata: 'MEM', name: 'Memphis Intl', city: 'Memphis', state: 'TN', lat: 35.0424, lng: -89.9767 },
  { iata: 'TYS', name: 'McGhee Tyson', city: 'Knoxville', state: 'TN', lat: 35.811, lng: -83.994 },
  { iata: 'CHA', name: 'Chattanooga Metropolitan', city: 'Chattanooga', state: 'TN', lat: 35.0353, lng: -85.2038 },
  { iata: 'SDF', name: 'Louisville Muhammad Ali Intl', city: 'Louisville', state: 'KY', lat: 38.1744, lng: -85.736 },
  { iata: 'LEX', name: 'Blue Grass', city: 'Lexington', state: 'KY', lat: 38.0365, lng: -84.6059 },
  { iata: 'CVG', name: 'Cincinnati/Northern Kentucky Intl', city: 'Cincinnati', state: 'KY', lat: 39.0488, lng: -84.6678 },

  // Midwest
  { iata: 'CMH', name: 'John Glenn Columbus Intl', city: 'Columbus', state: 'OH', lat: 39.998, lng: -82.8919 },
  { iata: 'CLE', name: 'Cleveland Hopkins Intl', city: 'Cleveland', state: 'OH', lat: 41.4117, lng: -81.8498 },
  { iata: 'DAY', name: 'Dayton Intl', city: 'Dayton', state: 'OH', lat: 39.9024, lng: -84.2194 },
  { iata: 'CAK', name: 'Akron-Canton', city: 'Akron', state: 'OH', lat: 40.9161, lng: -81.4422 },
  { iata: 'DTW', name: 'Detroit Metropolitan Wayne County', city: 'Detroit', state: 'MI', lat: 42.2162, lng: -83.3554 },
  { iata: 'GRR', name: 'Gerald R. Ford Intl', city: 'Grand Rapids', state: 'MI', lat: 42.8808, lng: -85.5228 },
  { iata: 'FNT', name: 'Bishop Intl', city: 'Flint', state: 'MI', lat: 42.9654, lng: -83.7436 },
  { iata: 'TVC', name: 'Cherry Capital', city: 'Traverse City', state: 'MI', lat: 44.7414, lng: -85.5822 },
  { iata: 'IND', name: 'Indianapolis Intl', city: 'Indianapolis', state: 'IN', lat: 39.7173, lng: -86.2944 },
  { iata: 'FWA', name: 'Fort Wayne Intl', city: 'Fort Wayne', state: 'IN', lat: 40.9785, lng: -85.1951 },
  { iata: 'SBN', name: 'South Bend Intl', city: 'South Bend', state: 'IN', lat: 41.7087, lng: -86.3173 },
  { iata: 'ORD', name: "Chicago O'Hare Intl", city: 'Chicago', state: 'IL', lat: 41.9742, lng: -87.9073 },
  { iata: 'MDW', name: 'Chicago Midway Intl', city: 'Chicago', state: 'IL', lat: 41.7868, lng: -87.7522 },
  { iata: 'MKE', name: 'Milwaukee Mitchell Intl', city: 'Milwaukee', state: 'WI', lat: 42.9472, lng: -87.8966 },
  { iata: 'MSN', name: 'Dane County Regional', city: 'Madison', state: 'WI', lat: 43.1399, lng: -89.3375 },
  { iata: 'GRB', name: 'Green Bay Austin Straubel Intl', city: 'Green Bay', state: 'WI', lat: 44.4851, lng: -88.1296 },
  { iata: 'ATW', name: 'Appleton Intl', city: 'Appleton', state: 'WI', lat: 44.2581, lng: -88.5191 },
  { iata: 'MSP', name: 'Minneapolis-Saint Paul Intl', city: 'Minneapolis', state: 'MN', lat: 44.8848, lng: -93.2223 },
  { iata: 'DLH', name: 'Duluth Intl', city: 'Duluth', state: 'MN', lat: 46.8421, lng: -92.1936 },
  { iata: 'RST', name: 'Rochester Intl', city: 'Rochester', state: 'MN', lat: 43.9083, lng: -92.5 },
  { iata: 'DSM', name: 'Des Moines Intl', city: 'Des Moines', state: 'IA', lat: 41.534, lng: -93.6631 },
  { iata: 'CID', name: 'The Eastern Iowa', city: 'Cedar Rapids', state: 'IA', lat: 41.8847, lng: -91.7108 },
  { iata: 'OMA', name: 'Eppley Airfield', city: 'Omaha', state: 'NE', lat: 41.3032, lng: -95.8941 },
  { iata: 'LNK', name: 'Lincoln', city: 'Lincoln', state: 'NE', lat: 40.851, lng: -96.7592 },
  { iata: 'MCI', name: 'Kansas City Intl', city: 'Kansas City', state: 'MO', lat: 39.2976, lng: -94.7139 },
  { iata: 'STL', name: 'St. Louis Lambert Intl', city: 'St. Louis', state: 'MO', lat: 38.7487, lng: -90.37 },
  { iata: 'SGF', name: 'Springfield-Branson Natl', city: 'Springfield', state: 'MO', lat: 37.2457, lng: -93.3886 },
  { iata: 'FAR', name: 'Hector Intl', city: 'Fargo', state: 'ND', lat: 46.9207, lng: -96.8158 },
  { iata: 'BIS', name: 'Bismarck', city: 'Bismarck', state: 'ND', lat: 46.7727, lng: -100.7467 },
  { iata: 'FSD', name: 'Sioux Falls Regional', city: 'Sioux Falls', state: 'SD', lat: 43.582, lng: -96.7419 },
  { iata: 'RAP', name: 'Rapid City Regional', city: 'Rapid City', state: 'SD', lat: 44.0453, lng: -103.0574 },
  { iata: 'ICT', name: 'Wichita Dwight D. Eisenhower Natl', city: 'Wichita', state: 'KS', lat: 37.6499, lng: -97.4331 },

  // South Central
  { iata: 'MSY', name: 'Louis Armstrong New Orleans Intl', city: 'New Orleans', state: 'LA', lat: 29.9934, lng: -90.258 },
  { iata: 'BTR', name: 'Baton Rouge Metropolitan', city: 'Baton Rouge', state: 'LA', lat: 30.5332, lng: -91.1496 },
  { iata: 'SHV', name: 'Shreveport Regional', city: 'Shreveport', state: 'LA', lat: 32.4466, lng: -93.8256 },
  { iata: 'LFT', name: 'Lafayette Regional', city: 'Lafayette', state: 'LA', lat: 30.2053, lng: -91.9876 },
  { iata: 'LIT', name: 'Bill and Hillary Clinton Natl', city: 'Little Rock', state: 'AR', lat: 34.7294, lng: -92.2243 },
  { iata: 'XNA', name: 'Northwest Arkansas Natl', city: 'Fayetteville', state: 'AR', lat: 36.2819, lng: -94.3068 },
  { iata: 'OKC', name: 'Will Rogers World', city: 'Oklahoma City', state: 'OK', lat: 35.3931, lng: -97.6007 },
  { iata: 'TUL', name: 'Tulsa Intl', city: 'Tulsa', state: 'OK', lat: 36.1984, lng: -95.8881 },
  { iata: 'DFW', name: 'Dallas Fort Worth Intl', city: 'Dallas', state: 'TX', lat: 32.8998, lng: -97.0403 },
  { iata: 'DAL', name: 'Dallas Love Field', city: 'Dallas', state: 'TX', lat: 32.8471, lng: -96.8518 },
  { iata: 'IAH', name: 'George Bush Intercontinental', city: 'Houston', state: 'TX', lat: 29.9902, lng: -95.3368 },
  { iata: 'HOU', name: 'William P. Hobby', city: 'Houston', state: 'TX', lat: 29.6454, lng: -95.2789 },
  { iata: 'AUS', name: 'Austin-Bergstrom Intl', city: 'Austin', state: 'TX', lat: 30.1975, lng: -97.6664 },
  { iata: 'SAT', name: 'San Antonio Intl', city: 'San Antonio', state: 'TX', lat: 29.5337, lng: -98.4698 },
  { iata: 'ELP', name: 'El Paso Intl', city: 'El Paso', state: 'TX', lat: 31.8072, lng: -106.3776 },
  { iata: 'MAF', name: 'Midland Intl Air & Space Port', city: 'Midland', state: 'TX', lat: 31.9425, lng: -102.2019 },
  { iata: 'LBB', name: 'Lubbock Preston Smith Intl', city: 'Lubbock', state: 'TX', lat: 33.6636, lng: -101.8228 },
  { iata: 'AMA', name: 'Rick Husband Amarillo Intl', city: 'Amarillo', state: 'TX', lat: 35.2194, lng: -101.7059 },
  { iata: 'CRP', name: 'Corpus Christi Intl', city: 'Corpus Christi', state: 'TX', lat: 27.7704, lng: -97.5012 },
  { iata: 'MFE', name: 'McAllen Intl', city: 'McAllen', state: 'TX', lat: 26.1758, lng: -98.2386 },
  { iata: 'HRL', name: 'Valley Intl', city: 'Harlingen', state: 'TX', lat: 26.2285, lng: -97.6544 },

  // Mountain & West
  { iata: 'ABQ', name: 'Albuquerque Intl Sunport', city: 'Albuquerque', state: 'NM', lat: 35.0402, lng: -106.609 },
  { iata: 'SAF', name: 'Santa Fe Regional', city: 'Santa Fe', state: 'NM', lat: 35.6171, lng: -106.0894 },
  { iata: 'DEN', name: 'Denver Intl', city: 'Denver', state: 'CO', lat: 39.8561, lng: -104.6737 },
  { iata: 'COS', name: 'Colorado Springs', city: 'Colorado Springs', state: 'CO', lat: 38.8058, lng: -104.7008 },
  { iata: 'GJT', name: 'Grand Junction Regional', city: 'Grand Junction', state: 'CO', lat: 39.1224, lng: -108.5267 },
  { iata: 'ASE', name: 'Aspen/Pitkin County', city: 'Aspen', state: 'CO', lat: 39.2232, lng: -106.8689 },
  { iata: 'EGE', name: 'Eagle County Regional', city: 'Vail', state: 'CO', lat: 39.6426, lng: -106.9177 },
  { iata: 'SLC', name: 'Salt Lake City Intl', city: 'Salt Lake City', state: 'UT', lat: 40.7899, lng: -111.9791 },
  { iata: 'PVU', name: 'Provo', city: 'Provo', state: 'UT', lat: 40.2192, lng: -111.7234 },
  { iata: 'SGU', name: 'St. George Regional', city: 'St. George', state: 'UT', lat: 37.0364, lng: -113.5103 },
  { iata: 'BOI', name: 'Boise', city: 'Boise', state: 'ID', lat: 43.5644, lng: -116.2228 },
  { iata: 'IDA', name: 'Idaho Falls Regional', city: 'Idaho Falls', state: 'ID', lat: 43.5146, lng: -112.0708 },
  { iata: 'BZN', name: 'Bozeman Yellowstone Intl', city: 'Bozeman', state: 'MT', lat: 45.7772, lng: -111.153 },
  { iata: 'BIL', name: 'Billings Logan Intl', city: 'Billings', state: 'MT', lat: 45.8077, lng: -108.5429 },
  { iata: 'MSO', name: 'Missoula Montana', city: 'Missoula', state: 'MT', lat: 46.9163, lng: -114.0906 },
  { iata: 'FCA', name: 'Glacier Park Intl', city: 'Kalispell', state: 'MT', lat: 48.3105, lng: -114.256 },
  { iata: 'JAC', name: 'Jackson Hole', city: 'Jackson', state: 'WY', lat: 43.6073, lng: -110.7377 },
  { iata: 'CPR', name: 'Casper/Natrona County Intl', city: 'Casper', state: 'WY', lat: 42.908, lng: -106.4644 },
  { iata: 'PHX', name: 'Phoenix Sky Harbor Intl', city: 'Phoenix', state: 'AZ', lat: 33.4373, lng: -112.0078 },
  { iata: 'AZA', name: 'Phoenix-Mesa Gateway', city: 'Mesa', state: 'AZ', lat: 33.3078, lng: -111.6555 },
  { iata: 'TUS', name: 'Tucson Intl', city: 'Tucson', state: 'AZ', lat: 32.1161, lng: -110.941 },
  { iata: 'LAS', name: 'Harry Reid Intl', city: 'Las Vegas', state: 'NV', lat: 36.084, lng: -115.1537 },
  { iata: 'RNO', name: 'Reno-Tahoe Intl', city: 'Reno', state: 'NV', lat: 39.4991, lng: -119.7681 },
  { iata: 'LAX', name: 'Los Angeles Intl', city: 'Los Angeles', state: 'CA', lat: 33.9416, lng: -118.4085 },
  { iata: 'BUR', name: 'Hollywood Burbank', city: 'Burbank', state: 'CA', lat: 34.2007, lng: -118.3587 },
  { iata: 'SNA', name: 'John Wayne Orange County', city: 'Santa Ana', state: 'CA', lat: 33.6762, lng: -117.8675 },
  { iata: 'ONT', name: 'Ontario Intl', city: 'Ontario', state: 'CA', lat: 34.056, lng: -117.6012 },
  { iata: 'LGB', name: 'Long Beach', city: 'Long Beach', state: 'CA', lat: 33.8177, lng: -118.1516 },
  { iata: 'SAN', name: 'San Diego Intl', city: 'San Diego', state: 'CA', lat: 32.7338, lng: -117.1933 },
  { iata: 'PSP', name: 'Palm Springs Intl', city: 'Palm Springs', state: 'CA', lat: 33.8303, lng: -116.507 },
  { iata: 'SFO', name: 'San Francisco Intl', city: 'San Francisco', state: 'CA', lat: 37.6213, lng: -122.379 },
  { iata: 'OAK', name: 'Oakland Intl', city: 'Oakland', state: 'CA', lat: 37.7126, lng: -122.2197 },
  { iata: 'SJC', name: 'San Jose Mineta Intl', city: 'San Jose', state: 'CA', lat: 37.3639, lng: -121.9289 },
  { iata: 'SMF', name: 'Sacramento Intl', city: 'Sacramento', state: 'CA', lat: 38.6951, lng: -121.5908 },
  { iata: 'FAT', name: 'Fresno Yosemite Intl', city: 'Fresno', state: 'CA', lat: 36.7762, lng: -119.7181 },
  { iata: 'SBA', name: 'Santa Barbara', city: 'Santa Barbara', state: 'CA', lat: 34.4262, lng: -119.8404 },
  { iata: 'MRY', name: 'Monterey Regional', city: 'Monterey', state: 'CA', lat: 36.587, lng: -121.8429 },
  { iata: 'SBP', name: 'San Luis Obispo County Regional', city: 'San Luis Obispo', state: 'CA', lat: 35.2368, lng: -120.6424 },
  { iata: 'STS', name: 'Charles M. Schulz-Sonoma County', city: 'Santa Rosa', state: 'CA', lat: 38.5089, lng: -122.8129 },
  { iata: 'PDX', name: 'Portland Intl', city: 'Portland', state: 'OR', lat: 45.5898, lng: -122.5951 },
  { iata: 'EUG', name: 'Eugene', city: 'Eugene', state: 'OR', lat: 44.1246, lng: -123.2119 },
  { iata: 'MFR', name: 'Rogue Valley Intl-Medford', city: 'Medford', state: 'OR', lat: 42.3742, lng: -122.8735 },
  { iata: 'RDM', name: 'Redmond Municipal', city: 'Redmond', state: 'OR', lat: 44.2541, lng: -121.15 },
  { iata: 'SEA', name: 'Seattle-Tacoma Intl', city: 'Seattle', state: 'WA', lat: 47.4502, lng: -122.3088 },
  { iata: 'PAE', name: 'Seattle Paine Field Intl', city: 'Everett', state: 'WA', lat: 47.9063, lng: -122.2816 },
  { iata: 'GEG', name: 'Spokane Intl', city: 'Spokane', state: 'WA', lat: 47.6199, lng: -117.5338 },
  { iata: 'PSC', name: 'Tri-Cities', city: 'Pasco', state: 'WA', lat: 46.2647, lng: -119.119 },
  { iata: 'BLI', name: 'Bellingham Intl', city: 'Bellingham', state: 'WA', lat: 48.7928, lng: -122.5375 },
  { iata: 'ANC', name: 'Ted Stevens Anchorage Intl', city: 'Anchorage', state: 'AK', lat: 61.1743, lng: -149.9985 },
  { iata: 'FAI', name: 'Fairbanks Intl', city: 'Fairbanks', state: 'AK', lat: 64.8151, lng: -147.8563 },
  { iata: 'JNU', name: 'Juneau Intl', city: 'Juneau', state: 'AK', lat: 58.3549, lng: -134.5763 },
  { iata: 'HNL', name: 'Daniel K. Inouye Intl', city: 'Honolulu', state: 'HI', lat: 21.3245, lng: -157.9251 },
  { iata: 'OGG', name: 'Kahului', city: 'Kahului', state: 'HI', lat: 20.8986, lng: -156.4305 },
  { iata: 'KOA', name: 'Ellison Onizuka Kona Intl', city: 'Kailua-Kona', state: 'HI', lat: 19.7388, lng: -156.0456 },
  { iata: 'LIH', name: 'Lihue', city: 'Lihue', state: 'HI', lat: 21.976, lng: -159.339 },
];

const EARTH_RADIUS_MILES = 3958.8;
const ROAD_CIRCUITY_FACTOR = 1.18;

export function haversineMiles(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_MILES * c;
}

export function findNearestAirports(
  lat: number,
  lng: number,
  limit = 3,
): NearestAirportMatch[] {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
  return US_AIRPORTS.map((airport) => {
    const straightLineMiles = haversineMiles(lat, lng, airport.lat, airport.lng);
    return {
      airport,
      straightLineMiles,
      drivingMiles: Math.max(1, Math.round(straightLineMiles * ROAD_CIRCUITY_FACTOR)),
    };
  })
    .sort((a, b) => a.straightLineMiles - b.straightLineMiles)
    .slice(0, Math.max(1, limit));
}

export function getAirportByIata(iata?: string): UsAirport | undefined {
  if (!iata) return undefined;
  const norm = iata.trim().toUpperCase();
  return US_AIRPORTS.find((a) => a.iata === norm);
}

export function extractUsStateCodeFromText(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const upper = trimmed.toUpperCase();
  // Exact 3-letter IATA code match
  if (/^[A-Z]{3}$/.test(upper)) {
    const byIata = getAirportByIata(upper);
    if (byIata) return byIata.state;
  }

  // Match ", ST" or " ST" or " ST 12345" at end or comma-separated
  const stateTokenMatch = upper.match(/(?:,\s*|\s+)([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?\s*$/);
  if (stateTokenMatch && VALID_US_STATE_CODES.has(stateTokenMatch[1])) {
    return stateTokenMatch[1];
  }

  // Match full state names anywhere in comma segments or suffix
  const segments = upper.split(',').map((s) => s.trim());
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i].replace(/\d{5}(?:-\d{4})?/, '').trim();
    if (US_STATE_NAMES_TO_CODES[seg]) {
      return US_STATE_NAMES_TO_CODES[seg];
    }
    if (VALID_US_STATE_CODES.has(seg)) {
      return seg;
    }
  }

  return null;
}

const LOCAL_US_PLACES: Record<string, { city: string; stateCode: string; lat: number; lng: number }> = {
  'bluffton, sc': { city: 'Bluffton', stateCode: 'SC', lat: 32.2371, lng: -80.8604 },
  'hilton head, sc': { city: 'Hilton Head Island', stateCode: 'SC', lat: 32.2163, lng: -80.7526 },
  'hilton head island, sc': { city: 'Hilton Head Island', stateCode: 'SC', lat: 32.2163, lng: -80.7526 },
  'beaufort, sc': { city: 'Beaufort', stateCode: 'SC', lat: 32.4316, lng: -80.6698 },
  'allentown, pa': { city: 'Allentown', stateCode: 'PA', lat: 40.6023, lng: -75.4714 },
  'bethlehem, pa': { city: 'Bethlehem', stateCode: 'PA', lat: 40.6259, lng: -75.3705 },
  'easton, pa': { city: 'Easton', stateCode: 'PA', lat: 40.6884, lng: -75.2207 },
  'savannah, ga': { city: 'Savannah', stateCode: 'GA', lat: 32.0809, lng: -81.0912 },
  'philadelphia, pa': { city: 'Philadelphia', stateCode: 'PA', lat: 39.9526, lng: -75.1652 },
  'atlanta, ga': { city: 'Atlanta', stateCode: 'GA', lat: 33.749, lng: -84.388 },
  'charleston, sc': { city: 'Charleston', stateCode: 'SC', lat: 32.7765, lng: -79.9311 },
  'naples, fl': { city: 'Naples', stateCode: 'FL', lat: 26.142, lng: -81.7948 },
  'destin, fl': { city: 'Destin', stateCode: 'FL', lat: 30.3935, lng: -86.4958 },
  'scottsdale, az': { city: 'Scottsdale', stateCode: 'AZ', lat: 33.4942, lng: -111.9261 },
  'sedona, az': { city: 'Sedona', stateCode: 'AZ', lat: 34.8697, lng: -111.761 },
  'boulder, co': { city: 'Boulder', stateCode: 'CO', lat: 40.015, lng: -105.2705 },
  'ann arbor, mi': { city: 'Ann Arbor', stateCode: 'MI', lat: 42.2808, lng: -83.743 },
  'fort worth, tx': { city: 'Fort Worth', stateCode: 'TX', lat: 32.7555, lng: -97.3308 },
  'plano, tx': { city: 'Plano', stateCode: 'TX', lat: 33.0198, lng: -96.6989 },
  'napa, ca': { city: 'Napa', stateCode: 'CA', lat: 38.2975, lng: -122.2869 },
  'santa monica, ca': { city: 'Santa Monica', stateCode: 'CA', lat: 34.0195, lng: -118.4912 },
  'virginia beach, va': { city: 'Virginia Beach', stateCode: 'VA', lat: 36.8529, lng: -75.978 },
  'alexandria, va': { city: 'Alexandria', stateCode: 'VA', lat: 38.8048, lng: -77.0469 },
  'arlington, va': { city: 'Arlington', stateCode: 'VA', lat: 38.8816, lng: -77.091 },
  'gatlinburg, tn': { city: 'Gatlinburg', stateCode: 'TN', lat: 35.7143, lng: -83.5102 },
  'park city, ut': { city: 'Park City', stateCode: 'UT', lat: 40.6461, lng: -111.498 },
  'cambridge, ma': { city: 'Cambridge', stateCode: 'MA', lat: 42.3736, lng: -71.1097 },
  'jersey city, nj': { city: 'Jersey City', stateCode: 'NJ', lat: 40.7178, lng: -74.0431 },
  'brooklyn, ny': { city: 'Brooklyn', stateCode: 'NY', lat: 40.6782, lng: -73.9442 },
};

export function resolveLocalPlaceFallback(
  query: string,
): { city: string; stateCode: string; lat: number; lng: number } | null {
  const trimmed = query.trim();
  if (!trimmed) return null;

  const normalizedKey = trimmed.toLowerCase().replace(/\s+/g, ' ');
  if (LOCAL_US_PLACES[normalizedKey]) {
    return LOCAL_US_PLACES[normalizedKey];
  }

  const upper = trimmed.toUpperCase();
  const exactAirport = getAirportByIata(upper);
  if (exactAirport) {
    return {
      city: exactAirport.city,
      stateCode: exactAirport.state,
      lat: exactAirport.lat,
      lng: exactAirport.lng,
    };
  }

  const parsedState = extractUsStateCodeFromText(trimmed);
  const cityPart = trimmed.split(',')[0].trim().toLowerCase();

  if (parsedState) {
    const knownByCityState = LOCAL_US_PLACES[`${cityPart}, ${parsedState.toLowerCase()}`];
    if (knownByCityState) {
      return knownByCityState;
    }
  }

  // Exact city + state match in US_AIRPORTS
  if (parsedState) {
    const cityStateMatch = US_AIRPORTS.find(
      (a) => a.state === parsedState && a.city.toLowerCase() === cityPart,
    );
    if (cityStateMatch) {
      return {
        city: cityStateMatch.city,
        stateCode: cityStateMatch.state,
        lat: cityStateMatch.lat,
        lng: cityStateMatch.lng,
      };
    }
  }

  // City name match in US_AIRPORTS (prefer state match if present)
  const cityMatch = US_AIRPORTS.find(
    (a) =>
      a.city.toLowerCase() === cityPart ||
      (cityPart.length >= 4 && a.city.toLowerCase().includes(cityPart)),
  );
  if (cityMatch) {
    return {
      city: cityMatch.city,
      stateCode: parsedState ?? cityMatch.state,
      lat: cityMatch.lat,
      lng: cityMatch.lng,
    };
  }

  // State-only fallback: use primary airport in that state
  if (parsedState) {
    const stateMatch = US_AIRPORTS.find((a) => a.state === parsedState);
    if (stateMatch) {
      return {
        city: stateMatch.city,
        stateCode: stateMatch.state,
        lat: stateMatch.lat,
        lng: stateMatch.lng,
      };
    }
  }

  return null;
}
