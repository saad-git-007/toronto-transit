// The places people travel to most, with the spot to travel to. The address service puts an airport in the middle of its runways and
// lists hotels first, and it cannot be asked at all without a connection. Other names people use stand after the first.
type Row = [names: string, lat: number, lon: number, area: string];
const GTA: Row[] = [
  ['Toronto Pearson Airport, Terminal 1|Toronto Pearson International Airport|Pearson International Airport|YYZ|Toronto Airport|Lester B Pearson', 43.6822, -79.6131, 'Mississauga'],
  ['Toronto Pearson Airport, Terminal 3|Pearson International Airport Terminal 3', 43.6868, -79.6209, 'Mississauga'],
  ['Billy Bishop Airport|Toronto City Airport|Island Airport|YTZ', 43.6317, -79.398, 'Toronto'],
  ['York University, Keele Campus|York U', 43.7741, -79.4999, 'North York'], ['York University, Glendon Campus', 43.7277, -79.3785, 'North York'],
  ['University of Toronto, St. George Campus|U of T|UofT', 43.6629, -79.3957, 'Toronto'], ['University of Toronto Scarborough|UTSC', 43.7844, -79.1863, 'Scarborough'], ['University of Toronto Mississauga|UTM', 43.5479, -79.6636, 'Mississauga'],
  ['Toronto Metropolitan University|TMU|Ryerson University', 43.6577, -79.38, 'Toronto'], ['McMaster University', 43.2617, -79.9226, 'Hamilton'], ['Ontario Tech University|UOIT', 43.9436, -78.8955, 'Oshawa'], ['Durham College, North Campus', 43.9436, -78.8955, 'Oshawa'],
  ['Humber Polytechnic, North Campus|Humber College', 43.7299, -79.6039, 'Etobicoke'], ['Humber Polytechnic, Lakeshore Campus|Humber College Lakeshore', 43.5968, -79.5225, 'Etobicoke'],
  ['Seneca Polytechnic, Newnham Campus|Seneca College', 43.7976, -79.3545, 'North York'], ['Centennial College, Progress Campus', 43.7835, -79.2316, 'Scarborough'], ['Mohawk College, Fennell Campus', 43.2384, -79.8837, 'Hamilton'],
  ['Sheridan College, Trafalgar Campus|Sheridan College Oakville', 43.4729, -79.6993, 'Oakville'], ['Sheridan College, Davis Campus|Sheridan College Brampton', 43.6562, -79.7411, 'Brampton'],
  ['SickKids Hospital|Hospital for Sick Children|Sick Kids', 43.658, -79.386, 'Toronto'], ['Toronto General Hospital', 43.6589, -79.3898, 'Toronto'], ['Mount Sinai Hospital', 43.6575, -79.392, 'Toronto'], ["St. Michael's Hospital", 43.6545, -79.3776, 'Toronto'],
  ['Sunnybrook Hospital|Sunnybrook Health Sciences Centre', 43.7218, -79.3769, 'North York'], ['North York General Hospital', 43.7696, -79.3637, 'North York'],
  ['Credit Valley Hospital', 43.5587, -79.7037, 'Mississauga'], ['Mississauga Hospital|Trillium Hospital', 43.5733, -79.608, 'Mississauga'], ['Brampton Civic Hospital', 43.7479, -79.7418, 'Brampton'], ['Mackenzie Richmond Hill Hospital|Mackenzie Health|York Central Hospital', 43.8726, -79.4485, 'Richmond Hill'],
  ['Southlake Hospital|Southlake Regional Health Centre|Newmarket Hospital', 44.0615, -79.4507, 'Newmarket'], ['Lakeridge Health Oshawa|Oshawa Hospital', 43.9058, -78.8672, 'Oshawa'], ['Oakville Trafalgar Memorial Hospital|Oakville Hospital', 43.4531, -79.765, 'Oakville'],
  ['Toronto Eaton Centre|CF Toronto Eaton Centre', 43.6546, -79.3812, 'Toronto'], ['Yorkdale Shopping Centre|Yorkdale Mall', 43.7253, -79.4515, 'North York'], ['Fairview Mall|CF Fairview Mall', 43.779, -79.3436, 'North York'], ['Scarborough Town Centre|STC', 43.775, -79.257, 'Scarborough'], ['Sherway Gardens|CF Sherway Gardens', 43.613, -79.5558, 'Etobicoke'],
  ['Square One Shopping Centre', 43.595, -79.646, 'Mississauga'], ['Vaughan Mills', 43.8235, -79.5378, 'Vaughan'], ['Bramalea City Centre', 43.714, -79.7229, 'Brampton'], ['Markville Mall|CF Markville', 43.8671, -79.2914, 'Markham'], ['Upper Canada Mall', 44.055, -79.4851, 'Newmarket'], ['Oshawa Centre', 43.8917, -78.8812, 'Oshawa'], ['Pacific Mall', 43.8272, -79.3064, 'Markham'],
  ["Canada's Wonderland", 43.8382, -79.5366, 'Vaughan'], ['CN Tower', 43.643, -79.387, 'Toronto'], ['Scotiabank Arena', 43.6438, -79.3799, 'Toronto'], ['Toronto Zoo', 43.8196, -79.1799, 'Scarborough'],
];
const CALGARY: Row[] = [
  ['Calgary International Airport|Calgary Airport|YYC', 51.1326, -114.011, 'Calgary'], ['University of Calgary|U of C|UofC', 51.0751, -114.1287, 'Calgary'], ['Mount Royal University|MRU', 51.011, -114.1276, 'Calgary'], ['SAIT', 51.063, -114.0913, 'Calgary'], ['Bow Valley College', 51.0474, -114.0578, 'Calgary'],
  ['Foothills Medical Centre|Foothills Hospital', 51.0684, -114.1281, 'Calgary'], ['Peter Lougheed Centre|Peter Lougheed Hospital', 51.0803, -113.9871, 'Calgary'], ['Rockyview General Hospital', 50.9878, -114.096, 'Calgary'], ['South Health Campus', 50.8826, -113.9486, 'Calgary'], ["Alberta Children's Hospital", 51.0755, -114.1456, 'Calgary'],
  ['Chinook Centre|CF Chinook Centre|Chinook Mall', 51.001, -114.075, 'Calgary'], ['Market Mall|CF Market Mall', 51.083, -114.158, 'Calgary'], ['Southcentre Mall', 50.9535, -114.0662, 'Calgary'], ['Scotiabank Saddledome', 51.0374, -114.053, 'Calgary'], ['Calgary Zoo', 51.0474, -114.0255, 'Calgary'], ['Heritage Park', 50.9801, -114.0955, 'Calgary'],
];
export interface Landmark { name: string; lat: number; lon: number; detail: string; also: string[] }
const of = (rows: Row[]): Landmark[] => rows.map(([names, lat, lon, detail]) => { const [name, ...also] = names.split('|'); return { name, lat, lon, detail, also }; });
export const LANDMARKS: Record<string, Landmark[]> = { gta: of(GTA), calgary: of(CALGARY) };
